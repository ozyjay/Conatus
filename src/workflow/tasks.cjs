const { asError } = require('../errors.cjs');
const {randomUUID} = require('node:crypto');

const key = 'codex.taskJournal';
const unresolved = new Set(['dispatching', 'running', 'unknown']);

const {summary} = require('../usage/task-result.cjs');

// Keep the raw completion checkpoint, link snapshot and session hooks inside Work.
/** @param {{id:string,chat:string,codex:string,state:string,share?:boolean,summary?:string,
 * threadId?:string,cwd?:string,model:string,effort:string,baseModelId?:string}} record */
function taskFacts({id,chat,codex,state,share,summary,threadId,cwd,model,effort,baseModelId}) {
  return {id,chat,codex,state,share,summary,threadId,cwd,model,effort,...(baseModelId && {baseModelId})};
}

class TaskCoordinator {
  /** @type {((outcome:{kind:'finished'|'recovered'|'unresolved',record:ReturnType<typeof taskFacts>}) => void) | undefined} */
  onOutcome;
  constructor(storage, handover, warn, storageKey = key) {
    this.storage = storage;
    this.handover = handover;
    this.warn = warn;
    // beforeTurn persists the thread ID before turn/start can be sent.
    this.storageKey = storageKey;
    const journal = structuredClone(storage.get(storageKey) ?? []);
    this.tasks = journal.filter(t => t.state !== 'dispatching' || t.threadId || t.turnId || t.completion);
    this.tail = Promise.resolve();
    // Rebuild older summaries from saved activity without running Codex again.
    for (const task of this.tasks) {
      const entry = handover.stores.codex.records.get(task.codex)?.entries.find(e => e.taskId === task.id);
      // Older versions could save a terminal journal before the exchange.
      if (unresolved.has(task.state) || task.completion ||
          (task.threadId && entry && entry.status !== task.state)) {
        task.state = 'unknown';
        delete task.summary;
        continue;
      }
      if (task.state !== 'completed' || entry?.status !== 'completed') continue;
      try { task.summary = summary(entry); }
      catch { this.warn('Could not refresh a saved task summary. Review its Codex thread.'); }
    }
    if (this.tasks.length !== journal.length) void this.save();
    const {chat, codex} = handover.sessions;
    this.chat = chat;
    this.codex = codex;
    chat.tasks = () => this.visible();
    codex.onConnected = () => void this.reconcile();
    handover.beforeUnlink = async link => {
      // A link created after dispatch can disappear before the terminal write.
      // Revoke pending updates first, even when both original endpoints were empty.
      for (const task of this.tasks) {
        if (unresolved.has(task.state) && task.links && (task.chat === link.chat || task.codex === link.codex)) {
          try { await this.save(task,{links:undefined}); }
          catch { throw Error('Could not save the unlink. Try again before refreshing the task.'); }
        }
      }
    };
    // Let activation restore both sessions and connect the outcome handler first.
    if (this.tasks.some(t => t.completion)) {
      this.localRecovery = Promise.resolve().then(() => this.recover(true));
    }
  }

  // Readers get detached task facts and a persistence barrier, never dispatch authority.
  history = {
    find: id => {
      const record = this.tasks.find(t => t.id === id);
      return record && taskFacts(record);
    },
    save: () => this.save(),
  };

  visible() {
    const id = this.handover.stores.chat.activeId;
    const positions = new Map(this.chat.entries.map((entry, index) => [entry.id, index]));
    return this.tasks.filter(t => t.chat === id && (!t.origin || positions.has(t.origin))).map(t => ({
      id:t.id, index:t.origin ? positions.get(t.origin) : t.index, state:t.state, summary:t.summary,
      share:t.share !== false, model:t.model, effort:t.effort, destination:t.destination,
      canShare:t.state === 'completed' && !this.codex.active,
      live:this.codex.active?.task?.id === t.id,
    }));
  }

  /** @param {object} [record] @param {object} [result] */
  save(record, result) {
    // Capture queued saves in order so a concurrent save cannot restore an
    // already finalised checkpoint. Publish the terminal state only on success.
    const saved = this.tail.then(async () => {
      const snapshot = this.tasks.map(task => task === record ? {...task,...result} : task);
      await this.storage.update(this.storageKey, structuredClone(snapshot));
      if (record && this.tasks.includes(record)) Object.assign(record,result);
    });
    this.tail = saved.catch(() => {
      if (!record) this.warn('Could not save task history. Check Codex before retrying.');
    });
    return saved;
  }

  clear() {
    this.preview = undefined;
    this.tasks = [];
    return this.save();
  }

  /** @param {object} [project]
   * @param {{workflow:string,task:string,hash:string,text:string}} [checkpoint] */
  review(index, project, checkpoint) {
    const entry = this.chat.entries[index];
    if (!Number.isSafeInteger(index) || !entry?.proposal ||
        entry.status !== 'completed' || this.tasks.some(t => t.chat === this.handover.stores.chat.activeId && t.index === index))
      throw Error('Choose an available Guide reply.');
    if (!this.codex.model || this.codex.needsLogin) throw Error('Connect to Codex and sign in first.');
    if (this.handover.pending) throw Error('Remove the attached context first.');
    this.handover.review('chat', 'act', index, undefined, undefined, project, checkpoint);
  }

  prepare(message) {
    const h = this.handover;
    const selection = h.selection(message);
    const {option, sourceId, items, text, index, inline} = selection;
    const checkpoint = option.value === 'checkpoint' ? selection.checkpoint : undefined;
    if (checkpoint && message.replace !== true) throw Error('Confirm the new conversation first.');
    if (!inline || (option.replace && !message.replace)) throw Error('Review this proposal again.');
    const brief = message.format === 'brief';
    if (brief && (typeof message.brief !== 'string' || !message.brief.trim())) throw Error('Enter a brief.');
    const attachment = {id:randomUUID(), source:'chat', sourceId, destinationId:option.id,
      format:brief ? 'brief' : 'original', text:brief ? message.brief : text,
      indices:items.map(e => e.index), position:items.at(-1).index+1};
    if (checkpoint) attachment.text += '\n\nSaved plan background (reference only)\n' + checkpoint.text;
    const {model, cwd} = this.codex;
    if (!this.chat.entries[index]?.proposal || this.tasks.some(t => t.chat === sourceId && t.index === index))
      throw Error('This proposal is no longer available.');
    if (!model || !this.codex.canUseWorkspace(cwd)) throw Error('Codex is unavailable.');
    this.preview = {id:randomUUID(), checkpoint, token:message.token, index, revision:h.revision(), attachment, model, cwd, destination:option.label, threadId:h.stores.codex.records.get(option.id)?.threadId, access:this.chat.access};
    h.post({type:'taskPreview', id:this.preview.id, attachment, model, candidateModels:this.codex.draftModels?.(), cwd, destination:option.label, threadId:this.preview.threadId,
      token:message.token, selectionId:message.selectionId, draft:this.chat.entries[index].instructions ?? this.chat.entries[index].reply});
  }

  valid(p) {
    return p && p === this.preview && p.token === this.handover.preview?.token && p.access === this.chat.access && p.revision === this.handover.revision()
      && p.model === this.codex.model && p.cwd === this.codex.cwd && this.codex.canUseWorkspace(p.cwd)
      && !this.chat.active && !this.codex.active && !this.codex.needsLogin;
  }

  /** @param {{id:string, draft:string, effort:string, modelId?:string, guidance?:boolean, share?:boolean, recommendation?:string, applied?:boolean, checkId?:number|string}} request */
  proposal({id, draft, effort, modelId, guidance = false, share = true, recommendation, applied, checkId}) {
    const p = this.preview;
    if (typeof guidance !== 'boolean' || typeof share !== 'boolean' || !p || !this.valid(p) || p.id !== id || typeof draft !== 'string' || !draft.trim())
      throw Error('Proposal changed. Review the task again.');
    const model = modelId === undefined ? p.model : this.codex.draftModel?.(modelId);
    if (!model || !(model.efforts.length ? model.efforts.includes(effort) : effort === ''))
      throw Error('The selected model and effort are unavailable. Review the selection and try again.');
    return {preview:p,request:{id,draft,effort,guidance,share,recommendation,applied,checkId,
      ...(model.id !== p.model.id && {modelId:model.id})}};
  }

  consume(p) {
    if (!this.valid(p)) throw Error('Proposal changed. Review the task again.');
    this.preview = undefined;
    this.handover.clear();
  }

  continuation({chat,codex,draft,reviewId}, previous) {
    const h = this.handover;
    h.idle();
    const index = this.chat.entries.length - 1;
    const review = this.chat.entries[index];
    const {model:base, cwd, threadId} = this.codex;
    const model = previous.baseModelId ? this.codex.draftModel?.(previous.model) : base;
    if (!review || review.id !== reviewId || review.dismissed ||
        review.reviewTask !== previous.id || this.tasks.some(t => t.origin === review.id) ||
        h.pending || h.preview || h.link('chat')?.codex !== codex ||
        !threadId || threadId !== previous.threadId || cwd !== previous.cwd ||
        !model || model.id !== previous.model || (previous.baseModelId && previous.baseModelId !== base?.id) ||
        this.codex.needsLogin || !this.codex.canUseWorkspace(cwd))
      throw Error('Check the linked Work session.');
    // Only the approved checklist supplies the request. Guide's suggestion is background.
    const attachment = {id:randomUUID(),source:'chat',sourceId:chat,destinationId:codex,
      format:'original',text:review.instructions === draft ? review.milestone?.evidence : review.instructions,
      indices:[index],position:index+1};
    return {preview:{index,attachment,model,cwd,threadId,destination:'Linked Work thread'},
      request:{id:randomUUID(),draft,effort:previous.effort,guidance:false,share:true,
        ...(previous.baseModelId && {modelId:model.id,baseModelId:previous.baseModelId})}};
  }

  destination(p) {
    const target = this.handover.stores.codex.records.get(p.attachment.destinationId);
    if (target?.threadId !== p.threadId) throw Error('Destination changed. Review the task again.');
    if (target?.cwd && target.cwd !== p.cwd) throw Error('Open the original workspace first.');
    return target;
  }

  dispatch({preview:p,request}, {planFile,milestone,recordPatch,workflow,step = undefined}) {
    const {id,draft,effort,guidance,share,recommendation,applied,checkId,modelId,allocationPolicy,allocationReason} = request;
    const model = modelId === undefined ? p.model : this.codex.draftModel?.(modelId);
    if (!model || !(model.efforts.length ? model.efforts.includes(effort) : effort === ''))
      throw Error('The selected model and effort are unavailable. Review the selection and try again.');
    const {sourceId:chat, destinationId:codex} = p.attachment;
    const origin = this.chat.entries[p.index];
    const record = {id, chat, codex, index:p.index, origin:origin.id, state:'dispatching', cwd:p.cwd,
      links:this.handover.linkSnapshot(chat,codex), share, guidance, model:model.id, effort, destination:p.destination,
      ...(modelId && {baseModelId:request.baseModelId ?? p.model.id})};
    const store = this.handover.stores.codex;
    const target = this.destination(p);
    this.tasks.push(record);
    const task = {
      id, guidance, commitMilestones:!!recordPatch, planFile, milestone, origin:record.origin, recommendation, applied, checkId,
      allocationPolicy, allocationReason,
      step, recordPatch, workflow, correction:workflow && origin.decision === 'correct' ? origin.reviewTask : undefined,
      persist:() => this.save(),
      beforeTurn: async threadId => {
        record.threadId = threadId;
        await store.flush();
        await this.save();
        if (!this.tasks.includes(record) || !this.codex.canUseWorkspace(p.cwd)) throw Error('Workspace changed.');
      },
      running: turnId => {
        if (record.state !== 'dispatching' || !this.tasks.includes(record)) return;
        Object.assign(record, {turnId, state:'running'});
        void this.save();
        this.chat.onChange();
      },
      unresolved: (entry, turnId) => {
        // A lost response still needs thread reconciliation. A failed initial
        // journal write stopped execution before a turn could be submitted.
        Object.assign(record,{state:entry.status,turnId});
        void this.save();
        this.publish(record,false);
      },
      finish: (entry, turnId) => {
        this.handover.changed();
        void this.complete(record,false,entry,turnId);
      },
    };
    if (store.activeId !== codex) {
      if (target) this.codex.restoreConversation(store.open(codex));
      else {
        store.activeId = codex;
        this.codex.newConversation();
      }
    }
    if (!this.codex.send(draft, effort, p.attachment, task, modelId === undefined ? undefined : {modelId})) {
      this.tasks.pop();
      throw Error('Codex is busy. Review the task again.');
    }
    return {kind:'accepted',record:taskFacts(record)};
  }

  publish(record, recovered) {
    if (record.chat === this.handover.stores.chat.activeId) {
      if (record.summary && record.share !== false) this.chat.historyRevision++;
      this.chat.onChange();
    }
    const kind = recovered ? 'recovered' : unresolved.has(record.state) ? 'unresolved' : 'finished';
    this.onOutcome?.({kind,record:taskFacts(record)});
  }

  async persistCompletion(record, recovered, entry, turnId) {
    const store = this.handover.stores.codex;
    const saved = store.records.get(record.codex);
    const index = saved?.entries.findIndex(e => e.taskId === record.id);
    if (!record.completion) {
      // Keep just the result in the pending journal. The original exchange owns
      // the draft and reviewed attachment. Neither is supplied by recovery.
      const {id,status,reply,error,activities} = entry;
      const completion = structuredClone({id,turnId,status,reply,error,activities});
      await this.save(record,{completion});
    }
    if (!this.tasks.includes(record)) return;
    const {id,turnId:turn,status,reply,error,activities} = record.completion;
    const original = saved?.entries[index];
    if (!original || (id && original.id !== id) || (record.threadId && saved.threadId !== record.threadId) ||
        (record.cwd && saved.cwd && record.cwd !== saved.cwd) ||
        (record.turnId && turn && record.turnId !== turn) || !['completed','failed','interrupted'].includes(status))
      throw Error('Work exchange changed.');
    const completed = {...original,status,reply,error,activities};
    if (!await store.replaceEntry(saved,index,completed)) throw Error('Work history changed.');
    if (!this.tasks.includes(record)) return;
    // Work saves the entire session when a turn finishes. Keep the checkpoint
    // until the next save will include the repaired exchange.
    if (recovered && store.activeId === record.codex) {
      if (store.records.get(record.codex)?.entries[index] !== completed) throw Error('Work history changed.');
      if (!this.codex.active) this.codex.restoreConversation(store.current());
      else if (!this.codex.restoreTaskEntry(index,completed)) throw Error('Active Work exchange changed.');
    }
    await this.handover.recoverLink(record,completed);
    if (!this.tasks.includes(record)) return;
    await this.save(record,{state:status,turnId:turn ?? record.turnId,summary:summary(completed),completion:undefined});
    return completed;
  }

  /** @param {object} [entry] @param {string} [turnId] */
  async complete(record, recovered, entry, turnId) {
    if (!this.tasks.includes(record) || !unresolved.has(record.state)) return;
    let completed;
    try {
      completed = await this.persistCompletion(record,recovered,entry,turnId);
    } catch {
      if (!this.tasks.includes(record)) return;
      record.state = 'unknown';
      this.warn('Could not save the Work result. Refresh the task in Guide before retrying.');
      if (!recovered) this.publish(record,false);
      return;
    }
    if (!completed || !this.tasks.includes(record)) return;
    if (recovered) this.codex.metrics?.resolveTask(record.id,completed);
    this.handover.sync();
    this.publish(record,recovered);
  }

  async reconcile() {
    await this.localRecovery;
    if (this.reconciling) return this.reconciling;
    this.reconciling = this.recover(false).finally(() => { this.reconciling = undefined; });
    return this.reconciling;
  }

  async recover(localOnly) {
    const client = this.codex.client;
    for (const record of this.tasks) {
      if (record.state !== 'unknown') continue;
      if (record.completion) {
        await this.complete(record,true);
        continue;
      }
      if (localOnly || !record.threadId || record.cwd !== this.codex.cwd) continue;
      try {
        const {thread} = await client.read(record.threadId);
        if (this.codex.server !== client.transport || !this.tasks.includes(record) || this.codex.active) continue;
        const matches = thread.turns.filter(t => record.turnId ? t.id === record.turnId :
          t.items.some(i => i.type === 'userMessage' && i.clientId === record.id));
        if (matches.length !== 1 || matches[0].status === 'inProgress') continue;
        const turn = matches[0];
        const store = this.handover.stores.codex;
        const saved = store.records.get(record.codex);
        const index = saved?.entries.findIndex(e => e.taskId === record.id);
        if (!(index >= 0) || (turn.itemsView !== undefined && turn.itemsView !== 'full')) continue;
        const entry = this.codex.recoverEntry(saved.entries[index], turn);
        await this.complete(record,true,entry,turn.id);
      } catch { this.warn('Could not confirm a Codex task. Review its thread before retrying.'); }
    }
  }

  async handle(message) {
    const h = this.handover;
    try {
      if (message.action === 'dismiss') {
        const entry = this.chat.entries[message.index];
        if (Number.isSafeInteger(message.index) && entry?.proposal && entry.status === 'completed') {
          entry.dismissed = message.dismissed === true;
          h.stores.chat.save({entries:this.chat.entries});
          this.chat.onChange();
        }
        return;
      }
      if (message.action === 'prepare') return this.prepare(message);
      if (message.action === 'cancel') { if (h.preview?.inline) h.clear(); this.preview = undefined; return; }
      const record = this.tasks.find(t => t.id === message.id && t.chat === h.stores.chat.activeId);
      if (!record) return;
      if (message.action === 'stop' && this.codex.active?.task?.id === record.id) return this.codex.stop();
      if (message.action === 'refresh') {
        if (record.state === 'unknown') {
          if (!record.completion && !this.codex.model) await this.codex.connect();
          else await this.reconcile();
        } else if (!unresolved.has(record.state) && !record.summary) {
          const entry = h.stores.codex.records.get(record.codex)?.entries.find(e => e.taskId === record.id);
          if (entry?.status === record.state) {
            record.summary = summary(entry);
            await this.save();
            if (record.share !== false) this.chat.historyRevision++;
            this.chat.onChange();
          }
        }
      }
      if (['share', 'finish'].includes(message.action) && record.state === 'completed') {
        if (h.pending) throw Error('Remove or send the attached context before reviewing another task.');
        const index = h.stores.codex.records.get(record.codex)?.entries.findIndex(e => e.taskId === record.id);
        if (!(index >= 0)) throw Error('Task exchange unavailable.');
        return h.review('chat', 'taskReturn', index, record.codex, message.action === 'finish' ? record : undefined);
      }
      if (message.action === 'open') {
        if (h.stores.codex.activeId !== record.codex) {
          if (this.codex.active) throw Error('Another Codex task is running.');
          const saved = h.stores.codex.open(record.codex);
          if (!saved) throw Error('Task history unavailable.');
          this.codex.restoreConversation(saved);
          h.changed();
        }
        h.post({type:'handoverOpen', mode:'codex'});
      }
    } catch (error) { h.post?.({type:'taskError', error:asError(error).message}); }
  }
}
module.exports = {TaskCoordinator};
