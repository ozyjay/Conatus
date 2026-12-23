const {randomUUID} = require('node:crypto');
const transitions = require('./workflow-transitions.cjs');
const {supported} = require('./workflow-effort.cjs');

// Live consent is never restored from workspace state.
class WorkflowCoordinator {
  version = 1;
  constructor({store,handover,history,reviewer,publish}) {
    this.store = store;
    this.reviewer = reviewer;
    this.history = history;
    this.h = handover;
    this.chat = handover.sessions.chat;
    this.work = handover.sessions.codex;
    this.signature = JSON.stringify(this.environment());
    this.publish = publish;
    this.state = this.store.load();
  }

  lastReview(w) {
    return this.chat.entries.findLast(e => e.reviewTask === w.task && e.decision && e.status === 'completed');
  }

  environment() {
    const {connection, access} = this.chat;
    return {model:connection.chatModel?.id, local:!!connection.local, automatic:!!connection.local?.automatic, root:this.chat.workspace?.(),
      web:access.web, files:access.files, skills:!!access.skills, ...this.reviewer.settings()};
  }

  matches(w) {
    return w.chat === this.h.stores.chat.activeId && w.codex === this.h.stores.codex.activeId;
  }

  // Reads must not reconcile permissions or run a review.
  snapshot(env = this.environment()) {
    const w = this.state;
    const active = !!w && this.matches(w);
    return structuredClone({type:'workflowState', version:this.version, env, workflow:active ? w : undefined, active});
  }

  sync() {
    this.publish(this.snapshot());
  }

  reconcile() {
    const env = this.environment();
    const signature = JSON.stringify(env);
    const settingsChanged = signature !== this.signature;
    if (settingsChanged) {
      this.signature = signature;
      this.version++;
    }
    const w = this.state;
    const interruption = transitions.interruption(w,{
      authorised:this.authorised, settingsChanged, matches:w && this.matches(w),
      linkId:w?.link && this.h.link('chat')?.id, revisionChanged:this.revision !== this.h.revision(),
      workActive:!!this.work.active,
    });
    if (interruption) return this.pause(interruption.reason);
    const snapshot = this.snapshot(env);
    const serial = JSON.stringify(snapshot);
    if (serial !== this.last) {
      this.last = serial;
      this.publish(snapshot);
    }
  }

  onChange() {
    this.reconcile();
    const w = this.state;
    if (transitions.readyForReview(w,{authorised:this.authorised, workActive:!!this.work.active,
      chatActive:!!this.chat.active, pending:!!this.h.pending, preview:!!this.h.preview})) {
      const controller = this.controller = new AbortController();
      void this.review(controller.signal).catch(() => {
        if (!controller.signal.aborted && this.state === w && this.authorised) this.pause('Review unavailable. Retry when ready.');
      });
    }
  }

  save() {
    return this.store.save(this.state);
  }

  set(stage, reason = '') {
    Object.assign(this.state,{stage,reason});
    const write = this.save();
    if (stage === 'waiting') this.onChange();
    else this.reconcile();
    return write;
  }

  pause(reason = 'Paused') {
    const {stopReview,transition} = transitions.pause(this.state,this.chat.entries.at(-1)?.reviewTask,reason);
    this.authorised = false;
    this.controller?.abort();
    if (stopReview) this.chat.stop();
    if (transition) this.set(transition.stage,transition.reason);
  }

  clear() {
    this.pause();
    this.state = undefined;
    this.reconcile();
    return this.save();
  }

  validate(config, share) {
    if (config === undefined) return;
    this.reconcile();
    const fields = ['goal','effort','adaptive','version'];
    if (!config || typeof config !== 'object' || Object.keys(config).some(key => !fields.includes(key)) ||
        !share || config.version !== this.version || typeof config.goal !== 'string' ||
        !config.goal.trim() || config.goal.length > 4000 || typeof config.adaptive !== 'boolean' ||
        !supported(this.chat.connection.chatModel,config.effort))
      throw Error('Check the goal, Guide model, effort and sharing settings before automating.');
  }

  prepare(chat, codex, config) {
    if (!config) return;
    const old = this.state;
    const continuing = old?.chat === chat && old.codex === codex && old.stage !== 'complete';
    return {id:continuing ? old.id : randomUUID(),config};
  }

  accepted(record, approval) {
    if (!approval) {
      if (this.authorised) this.pause('Automation is off for this task.');
      return;
    }
    const {id,config} = approval;
    const {chat,codex,id:task} = record;
    const old = this.state;
    this.state = {id, chat, codex, task, goal:config.goal.trim(),
      adaptive:config.adaptive, effort:config.effort, count:old?.id === id ? old.count : 0};
    this.authorised = true;
    this.set('working');
  }

  finished(record, recovered = false) {
    const w = this.state;
    if (w?.task !== record.id) return;
    if (record.state === 'completed' && !w.counted) {
      w.count++;
      w.counted = true;
      this.save();
      this.reconcile();
    }
    const next = transitions.afterWork(w,record,{recovered,authorised:this.authorised,linkId:this.h.link('chat',w.chat)?.id});
    if (!next) return;
    if ('reason' in next) return this.pause(next.reason);
    w.link = next.link;
    this.set(next.stage);
  }

  handle(message) {
    if (message.action === 'sync') return this.sync();
    if (!['pause','end','resume'].includes(message.action)) return;
    this.reconcile();
    const w = this.state;
    const action = transitions.command(w,message);
    if (!action) return;
    if (action === 'pause') return this.pause();
    if (action === 'end') { void this.clear().catch(() => {}); return; }
    try { this.validate(message.config,true); }
    catch { return this.pause('Review the updated Guide settings.'); }
    const record = this.history.find(w.task);
    const link = this.h.link('chat');
    if (!transitions.canResume(w,record,this.matches(w),link?.codex))
      return this.pause('Open the original linked conversations to resume.');
    if (record.state === 'completed' && !w.counted) { w.count++; w.counted = true; }
    const next = transitions.resume(w,record,{activeTask:this.work.active?.task?.id,reviewed:this.lastReview(w)});
    if (!next) return;
    if (next.stage === 'paused') return this.pause(next.reason);
    const {effort,adaptive,goal} = message.config;
    Object.assign(w,{goal:goal.trim(),effort,adaptive,link:link?.id});
    this.authorised = true;
    this.set(next.stage,next.reason);
  }

  current(w, signal) {
    this.reconcile();
    return !signal.aborted && this.state === w && this.authorised;
  }

  async review(signal) {
    const w = this.state;
    const record = this.history.find(w.task);
    const entry = this.work.entries.find(e => e.taskId === w.task);
    const next = transitions.startReview(w,record,{hasEntry:!!entry,reviewed:this.lastReview(w)});
    if (!next) return;
    if ('reason' in next) return this.pause(next.reason);
    const revision = this.h.revision();
    this.revision = revision;
    await Promise.all([this.set(next.stage), this.h.stores.codex.flush(), this.history.save()]);
    if (!this.current(w,signal)) return;
    const check = await this.reviewer.assess(w,entry,record.summary,signal);
    if (!this.current(w,signal) || !check) return;
    const checked = transitions.afterCheck(w,this.authorised,check.question);
    if (!checked) return;
    if ('reason' in checked) return this.pause(checked.reason);
    w.review = randomUUID();
    await this.set(checked.stage);
    if (!this.current(w,signal)) return;
    if (revision !== this.h.revision() || this.chat.active || this.work.active || this.h.pending || this.h.preview)
      return this.pause('Conversation changed. Review before retrying.');
    const context = {entry,summary:record.summary,check};
    if (!this.reviewer.start(w,context,review => this.reviewed(w,review,signal)))
      this.pause('Guide is unavailable.');
  }

  reviewed(w,review,signal) {
    if (this.state !== w || signal.aborted) return;
    const outcome = transitions.afterReview(w,review);
    if (!outcome) return;
    if (outcome.stage === 'paused') return this.pause(outcome.reason);
    if (outcome.stage === 'complete') this.authorised = false;
    this.set(outcome.stage,outcome.reason);
  }

}

module.exports = {WorkflowCoordinator};
