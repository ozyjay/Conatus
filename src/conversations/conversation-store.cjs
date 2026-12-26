const { randomUUID } = require('node:crypto');

function turnId(recordId, entry, index) {
  return entry.id ?? recordId + '/' + index;
}

/**
 * @param {{id?: string | null, status: string, activities?: {status: string}[]}} entry
 * @param {string} recordId
 * @param {number} index
 * @returns {void}
 */
function restoreEntry(entry, recordId, index) {
  entry.id = turnId(recordId, entry, index);
  if (entry.status !== 'inProgress') return;
  entry.status = 'interrupted';
  for (const activity of entry.activities ?? []) {
    if (activity.status === 'inProgress') activity.status = 'interrupted';
  }
}

function restore(record) {
  if (!record) return undefined;
  const restored = structuredClone(record);
  for (const [index, entry] of restored.entries.entries()) {
    restoreEntry(entry, restored.id, index);
  }
  return restored;
}

class ConversationStore {
  /** @type {Promise<unknown>} */
  #writeTail = Promise.resolve();
  #recovered = new WeakMap();

  constructor(storage, mode, onError) {
    this.storage = storage;
    this.key = 'conversations.' + mode;
    this.onError = onError;
    const saved = storage.get(this.key);
    this.activeId = saved?.activeId;
    this.records = new Map((saved?.records ?? []).map(record => [record.id, record]));
  }

  current() {
    return restore(this.records.get(this.activeId));
  }

  list() {
    return [...this.records.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** @param {{entries:object[], threadId?:string, cwd?:string, streamId?:string}} record */
  save({ entries, threadId, cwd, streamId }) {
    if (!entries.length) return;
    this.activeId ??= randomUUID();
    this.records.set(this.activeId, {
      id: this.activeId,
      entries: structuredClone(entries),
      threadId,
      cwd,
      streamId: streamId ?? this.records.get(this.activeId)?.streamId,
      updatedAt: Date.now(),
    });
    this.write();
  }

  open(id) {
    const record = restore(this.records.get(id));
    if (!record) return undefined;
    this.activeId = id;
    this.write();
    return record;
  }

  /** @param {string} [id] */
  startNew(id) {
    this.activeId = id;
    this.write();
  }

  clear() {
    this.activeId = undefined;
    this.records.clear();
    return this.#enqueue(() => this.storage.update(this.key, undefined));
  }

  /** @param {Set<string>} ids */
  remove(ids) {
    if (!ids.size) return;
    for (const id of ids) this.records.delete(id);
    if (this.activeId && ids.has(this.activeId)) this.activeId = undefined;
    return this.flush();
  }

  removeTurn(record, index) {
    const entries = record.entries.flatMap((entry, position) => position === index ? []
      : [entry.id == null ? {...entry, id:turnId(record.id, entry, position)} : entry]);
    this.records.set(record.id, {...record, entries});
    return this.flush();
  }

  async replaceEntry(saved, index, entry) {
    if (this.records.get(saved.id) !== saved) return false;
    const activeId = this.activeId;
    const updated = {...saved, entries:saved.entries.slice()};
    updated.entries[index] = entry;
    const records = [...this.records.values()].map(record => record === saved ? updated : record);
    return this.#enqueue(async () => {
      if (this.records.get(saved.id) !== saved) return false;
      await this.#persist(activeId, records);
      if (this.records.get(saved.id) !== saved) return false;
      this.#recovered.set(saved, updated);
      this.records.set(saved.id, updated);
      return true;
    });
  }

  flush(records = [...this.records.values()]) {
    const activeId = this.activeId;
    return this.#enqueue(() => this.#persist(activeId, records));
  }

  #persist(activeId, records) {
    // A selection change queued during recovery still references the old record.
    // Only carry the recovery forward for that exact version, never a newer save.
    return this.storage.update(this.key, {
      activeId,
      records: records.map(record => this.#recovered.get(record) ?? record),
    });
  }

  /**
   * @template T
   * @param {() => PromiseLike<T>} write
   * @returns {Promise<T>}
   */
  #enqueue(write) {
    const result = this.#writeTail.then(write);
    // Keep the queue usable while leaving this write's error with its caller.
    this.#writeTail = result.catch(() => {});
    return result;
  }

  write() {
    void this.flush().then(undefined, this.onError);
  }
}

module.exports = { ConversationStore, turnId };
