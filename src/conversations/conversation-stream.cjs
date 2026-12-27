const { randomUUID } = require('node:crypto');
const { turnId } = require('./conversation-store.cjs');

const modes = ['chat', 'codex'];

function compareTurns(a, b) {
  return a.startedAt - b.startedAt;
}

function firstTime(record) {
  const first = record?.entries.find(entry => Number.isFinite(entry.startedAt));
  return record?.entries[0]?.startedAt ?? (first ? first.startedAt - 1 : record?.updatedAt ?? 0);
}

class ConversationStream {
  constructor(stores, sessions, handover) {
    this.stores = stores;
    this.sessions = sessions;
    this.handover = handover;
  }

  id(mode, id = this.stores[mode].activeId) {
    if (!id) return;
    const record = this.stores[mode].records.get(id);
    return record?.streamId ?? id;
  }

  groups(isLocal) {
    const groups = new Map();
    for (const mode of modes) {
      for (const record of this.stores[mode].list()) {
        const first = record.entries[0];
        if (!first || !!first.ollama !== isLocal) continue;
        const id = this.id(mode, record.id);
        const group = groups.get(id) ?? {id, updatedAt:0, firstAt:Infinity};
        group[mode] ??= record.id;
        group.updatedAt = Math.max(group.updatedAt, record.updatedAt);
        const firstAt = firstTime(record);
        if (firstAt < group.firstAt) {
          group.firstAt = firstAt;
          group.label = first.draft.trim().replace(/\s+/g, ' ').slice(0, 80) || (first.imageCount ? 'Pasted image' : '');
        }
        groups.set(id, group);
      }
    }
    return [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  restore(isLocal) {
    const groups = this.groups(isLocal);
    const current = groups.find(group => modes.some(mode => group[mode] && group.id === this.id(mode)));
    // Preserve the selected Work thread within a conversation after a restart.
    const codex = current && this.id('codex') === current.id && this.stores.codex.records.has(this.stores.codex.activeId)
      ? this.stores.codex.activeId : current?.codex;
    this.open(current && {...current, codex});
  }

  recordIds(id) {
    const forMode = mode => new Set(this.stores[mode].list()
      .filter(record => this.id(mode, record.id) === id).map(record => record.id));
    return {chat:forMode('chat'), codex:forMode('codex')};
  }

  remove(id, ids) {
    const current = modes.some(mode => this.id(mode) === id);
    const writes = modes.map(mode => this.stores[mode].remove(ids[mode]));
    writes.push(this.handover.removeConversations(ids));
    if (current) this.open();
    else this.sessions.chat.onChange();
    return Promise.all(writes);
  }

  findTurn(mode, streamId, id) {
    if (!modes.includes(mode) || typeof streamId !== 'string' || typeof id !== 'string' ||
        this.id(mode) !== streamId) return;
    const store = this.stores[mode];
    const index = this.sessions[mode].entries.findIndex(entry => entry.id === id);
    if (index >= 0) return {entry:this.sessions[mode].entries[index], index, record:store.records.get(store.activeId)};
    if (mode !== 'codex') return;
    for (const record of store.records.values()) {
      if (record.id === store.activeId || this.id(mode, record.id) !== streamId) continue;
      const index = record.entries.findIndex((entry, position) => turnId(record.id, entry, position) === id);
      if (index >= 0) return {entry:record.entries[index], index, record};
    }
  }

  removeTurn(mode, {entry, record, index}, tasks) {
    const store = this.stores[mode];
    const writes = [store.removeTurn(record, index),
      tasks.removeTurn(mode, record.id, entry, index),
      this.handover.removeTurn(mode, record.id, index)];
    if (record.id === store.activeId) this.sessions[mode].removeTurn(index);
    else this.sessions.codex.onChange();
    if (mode === 'codex') this.sessions.chat.onChange();
    return Promise.all(writes);
  }

  open(group) {
    if (modes.some(mode => this.sessions[mode].active) || this.sessions.codex.goalRunning || this.sessions.codex.goalChange) return false;
    const id = group?.id ?? randomUUID();
    const records = modes.map(mode => {
      const store = this.stores[mode];
      if (group?.[mode]) return store.open(group[mode]);
      store.startNew(id);
    });
    for (const [index, mode] of modes.entries()) this.sessions[mode].restoreConversation(records[index]);
    for (const {startedAt} of this.rows('chat')) this.lastTurn = Math.max(this.lastTurn ?? 0, startedAt);
    this.handover.changed();
    return true;
  }

  ensure() {
    if (!this.stores.chat.activeId && !this.stores.codex.activeId) this.open();
  }

  nextTurn() {
    this.lastTurn = Math.max(Date.now(), (this.lastTurn ?? 0) + 1);
    return this.lastTurn;
  }

  info(mode) {
    const store = this.stores[mode];
    const streamId = this.id(mode);
    return {streamId, firstAt:firstTime(store.records.get(store.activeId)),
      ...(mode === 'codex' && {earlierWork:this.earlierWork(streamId)})};
  }

  earlierWork(id) {
    const store = this.stores.codex;
    return store.list().filter(record => record.id !== store.activeId && this.id('codex', record.id) === id)
      .reverse().flatMap(record => record.entries.map((entry, index) => ({
        entry:entry.id == null ? {...entry, id:turnId(record.id, entry, index)} : entry,
        startedAt:entry.startedAt ?? firstTime(record),
      })));
  }

  rows(mode) {
    const id = this.id(mode);
    if (!id) return [];
    const rows = this.earlierWork(id).map(row => ({...row, mode:'codex', index:-1}));
    for (const route of modes) {
      if (this.id(route) !== id) continue;
      const store = this.stores[route];
      const saved = store.records.get(store.activeId);
      rows.push(...this.sessions[route].entries.map((entry, index) => ({
        mode:route, entry, index, startedAt:entry.startedAt ?? firstTime(saved),
      })));
    }
    return rows.sort(compareTurns);
  }

  workContext() {
    const work = this.sessions.codex;
    const through = work.threadId && work.entries.findLast(entry => entry.status === 'completed' && entry.streamThrough)?.streamThrough;
    const rows = this.rows('codex').filter(row => row.entry.status === 'completed' && row.entry.reply?.trim() &&
      (row.mode === 'chat' || row.index < 0) && row.startedAt > (through ?? -1));
    if (!rows.length) return;
    const exchanges = rows.slice(-12).map(({mode, entry}) => ({
      mode:mode === 'chat' ? 'Guide' : 'Work', user:entry.draft.slice(0, 2000), assistant:entry.reply.slice(0, 4000),
    }));
    return {through: rows.at(-1).startedAt, text: JSON.stringify(exchanges)};
  }
}

module.exports = { ConversationStream };
