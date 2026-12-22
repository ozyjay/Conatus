const {randomUUID} = require('node:crypto');
const {summary} = require('../usage/task-result.cjs');
const transitions = require('./workflow-transitions.cjs');
const {validateAutomation,planMarkdown} = require('./workflow-plan.cjs');
const {preparePlan,saveReview} = require('./project-plans.cjs');
const {recentActivity} = require('./workflow-review.cjs');
const {WorkBudget} = require('./work-allocation.cjs');

// Live consent is never restored from workspace state.
class WorkflowCoordinator {
  /** @type {((request:{id:string, reviewId:string, taskId:string}) => void) | undefined} */
  onContinuation;
  correctionOptions;
  runUntilComplete = false;
  localReview = false;
  /** @type {string|undefined} */
  workFallback;
  /** @type {WorkBudget|undefined} */
  workBudget;
  version = 1;
  constructor({store,plans,warn,handover,history,reviewer,publish,verify}) {
    this.plans = plans;
    this.store = store;
    this.reviewer = reviewer;
    this.verify = verify;
    this.history = history;
    this.h = handover;
    this.chat = handover.sessions.chat;
    this.work = handover.sessions.codex;
    this.signature = JSON.stringify(this.environment());
    this.publish = publish;
    this.warn = warn;
    const {state,otherPlans} = this.store.load();
    this.otherPlans = otherPlans;
    this.state = state;
  }

  async reconnect(w, project) {
    this.h.idle();
    if (this.state !== w || this.authorised || w.stage !== 'paused' ||
        w.chat !== this.h.stores.chat.activeId || w.codex !== this.h.stores.codex.activeId)
      throw Error('Workflow changed. Open the plan again.');
    if (w.project.name !== project.name && this.plans.locate(w.project.name))
      throw Error('The original plan is available again. Open it before continuing.');
    if (this.otherPlans.some(other => other.project?.name === project.name))
      throw Error('This plan is already linked to another workflow.');
    const doc = this.plans.check(project);
    if (doc.project.archived || !doc.plan.pending.length) throw Error('Choose an unfinished plan.');
    Object.assign(w,{project:doc.project,goal:doc.goal,plan:doc.plan,unavailable:false});
    this.version++;
    await this.set('paused','Plan reconnected. Review settings to resume this session.');
  }

  // Selecting a file creates only a local, editable proposal. The document
  // cannot grant tool permissions, change providers or approve a Work run.
  offer(project) {
    this.h.idle();
    if (this.authorised && this.state?.stage !== 'approval') throw Error('Pause automation before changing plans.');
    const {plan} = this.plans.check(project);
    if (!plan.pending.length) throw Error('All milestones in this plan are complete.');
    this.chat.entries.push({id:randomUUID(),startedAt:this.chat.nextConversationTurn?.() ?? Date.now(),project,proposal:true,status:'completed',
      draft:'Continue project plan · ' + project.name,
      reply:'Next milestone from the saved plan\n\n' + plan.pending[0],
      instructions:plan.pending[0],...(this.chat.connection.local && {ollama:this.chat.connection.local.tag})});
    this.chat.historyRevision++;
    this.chat.onSave({entries:this.chat.entries});
    this.chat.onChange();
  }

  projectFor(entry) {
    if (!entry?.project) return;
    const {goal,plan,project} = this.plans.check(entry.project);
    return {goal,plan,project};
  }

  // Direct turns have no task sharing policy. Preview only bounded facts and
  // require a fresh opt-in before including them in a Guide review.
  followUps(w) {
    if (!w?.plan || w.stage !== 'paused') return [];
    const entries = this.work.entries;
    const start = entries.findIndex(e => e.taskId === w.task);
    if (start < 0) return [];
    const previous = this.chat.entries.findLast(e => e.reviewTask === w.task &&
      e.status === 'completed' && e.decision && e.decision !== 'blocked' && e.through)?.through;
    const after = previous ? entries.findIndex(e => e.id === previous) : start;
    if (after < start) return [];
    return entries.slice(after + 1).filter(e => !e.taskId && e.id && e.status === 'completed').slice(-5);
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

  // Reads must not reconcile permissions, select a saved plan or run a review.
  snapshot(env = this.environment()) {
    const w = this.state;
    const active = !!w && this.matches(w);
    return structuredClone({type:'workflowState', commitMilestones:!!this.git,
      runUntilComplete:this.runUntilComplete, version:this.version, env,
      followUps:active ? this.followUps(w).map(summary) : [], workflow:active ? w : undefined, active});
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
    const index = this.authorised ? -1 : this.otherPlans.findIndex(w => this.matches(w));
    if (index >= 0) {
      if (this.state) this.otherPlans.push(this.state);
      this.state = this.otherPlans.splice(index,1)[0];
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
    return this.store.save(this.state,this.otherPlans);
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
    this.recovery = undefined;
    this.authorised = false;
    this.git = undefined;
    this.runUntilComplete = false;
    this.workFallback = undefined;
    this.workBudget = undefined;
    this.localReview = false;
    this.controller?.abort();
    if (stopReview) this.chat.stop();
    if (transition) this.set(transition.stage,transition.reason);
  }

  clear(all = true) {
    if (all) this.otherPlans = [];
    this.pause();
    this.state = undefined;
    this.reconcile();
    return this.save();
  }

  exportPlan(id) {
    const w = this.state;
    if (w?.plan && w.id === id && w.chat === this.h.stores.chat.activeId && w.codex === this.h.stores.codex.activeId)
      return planMarkdown(w);
  }

  validate(config, share, destination = this.h.stores.codex.activeId, source = /** @type {any} */ (undefined)) {
    if (!config) return;
    this.reconcile();
    const w = this.state;
    if (!source && this.otherPlans.some(plan => plan.chat === this.h.stores.chat.activeId && plan.codex === destination))
      throw Error('Open the linked conversation to resume its plan.');
    const same = !source && w && w.stage !== 'complete' && w.chat === this.h.stores.chat.activeId && w.codex === destination;
    if (config.planTask !== (same && w.plan ? w.task : undefined))
      throw Error('The plan changed. Reopen task review.');
    const previous = source || (same ? w : undefined);
    if (previous?.unavailable) throw Error('Reopen the project plan first.');
    if (previous?.project) this.plans.check(previous.project);
    if (config.localReview !== undefined && (config.localReview !== true || !config.plan ||
        !this.chat.access.files || !['apple','ollama'].includes(this.reviewer.settings().checker)))
      throw Error('Local verification requires a local checker, workspace reads and a plan.');
    validateAutomation(config,previous,{share,version:this.version,model:this.chat.connection.chatModel,hasPlans:!!this.plans});
    return previous;
  }

  prepare(chat, codex, config, previous, git) {
    if (!config) return;
    const prepared = preparePlan(this.plans,config,previous);
    const old = this.state;
    const same = old && old.project?.name === prepared.project?.name && old.chat === chat &&
      (old.codex === codex || (old === previous && old.project)) && old.stage !== 'complete';
    return {id:same ? old.id : randomUUID(),prepared,config,git};
  }

  accepted(record, approval) {
    if (!approval) {
      if (this.authorised) this.pause('Automation is off for this task.');
      return;
    }
    const {id,prepared,config,git} = approval;
    this.recovery = undefined;
    const {chat,codex,id:task} = record;
    const old = this.state;
    const same = old && old.id === id;
    if (old?.plan && (old.chat !== chat || old.codex !== codex)) {
      this.otherPlans.push(old.stage === 'complete' ? old : {...old,stage:'paused',reason:'Review settings to resume this plan.'});
    }
    if (prepared.project) this.otherPlans = this.otherPlans.filter(item =>
      !(item.chat === chat && item.codex === codex) && item.project?.name !== prepared.project.name);
    this.state = {id, chat, codex, task,
      adaptive:config.adaptive, effort:config.effort, count:same ? old.count : 0,
      ...prepared};
    this.git = git;
    this.runUntilComplete = config.runUntilComplete === true;
    this.localReview = config.localReview === true;
    if (!config.adaptiveWork) this.workFallback = undefined;
    else if (old?.stage !== 'continuing') this.workFallback = record.effort;
    if (!config.workBudget) this.workBudget = undefined;
    else if (old?.stage !== 'continuing') this.workBudget = new WorkBudget(config.workBudget);
    this.authorised = true;
    this.set('working');
  }

  logWork(w,record) {
    if (this.chat.workspace && record.cwd && record.cwd !== this.chat.workspace()) throw Error('Workspace changed.');
    if (w.logged === record.id) return;
    this.plans.recordWork(w,record);
    w.logged = record.id;
  }

  // Recovery may append evidence, but never starts a review.
  finished(record, recovered = false) {
    const w = this.state;
    if (w?.task !== record.id) return;
    const log = w.project && !w.unavailable && record.share && record.summary && w.logged !== record.id;
    const count = record.state === 'completed' && !w.counted;
    if (log) {
      try { this.logWork(w,record); }
      catch { return this.planConflict(); }
    }
    if (count) {
      w.count++;
      w.counted = true;
    }
    if (log || count) this.save();
    if (count) this.reconcile();
    const verificationRequired = this.runUntilComplete || !!this.git;
    const entry = verificationRequired && this.work.entries.find(e => e.taskId === record.id);
    const next = transitions.afterWork(w,record,{recovered,authorised:this.authorised,verificationRequired,
      verification:entry && this.verify(entry).outcome,linkId:this.h.link('chat',w.chat)?.id});
    if (!next) return;
    if ('reason' in next) return this.pause(next.reason);
    w.link = next.link;
    this.set(next.stage);
  }

  planConflict() {
    const reason = 'Could not update the project plan. Save your edits and reopen it from Plans.';
    this.warn(reason);
    this.pause(reason);
  }

  handle(message) {
    if (message.action === 'sync') return this.sync();
    if (!['pause','end','resume'].includes(message.action)) return;
    this.reconcile();
    const w = this.state;
    const action = transitions.command(w,message);
    if (!action) return;
    if (action === 'pause') return this.pause();
    if (action === 'end') { void this.clear(false).catch(() => {}); return; }
    try { this.validate(message.config, true); }
    catch { return w.project ? this.planConflict() : this.pause('Review the updated Guide settings.'); }
    const record = this.history.find(w.task);
    const link = this.h.link('chat');
    if (!transitions.canResume(w,record,this.matches(w),link?.codex))
      return this.pause('Open the original linked conversations to resume.');
    if (record.state === 'completed' && !w.counted) { w.count++; w.counted = true; }
    const later = this.followUps(w);
    const summaries = message.config.followUps ? later.map(summary) : [];
    const next = transitions.resume(w,record,{
      activeTask:this.work.active?.task?.id,reviewed:this.lastReview(w),hasFollowUps:later.length > 0,
      summariesChanged:!!message.config.followUps && JSON.stringify(message.config.followUps) !== JSON.stringify(summaries),
      hasPlan:!!message.config.plan});
    if (!next) return;
    if (next.stage === 'paused') return this.pause(next.reason);
    const {effort,adaptive} = message.config;
    try { Object.assign(w,preparePlan(this.plans,message.config,w),{effort,adaptive,link:link?.id}); }
    catch { return this.planConflict(); }
    this.authorised = true;
    if (next.stage === 'waiting' && w.plan) this.recovery = {summaries,through:later.at(-1)?.id};
    this.set(next.stage,next.reason);
  }

  current(w, signal) {
    this.reconcile();
    return !signal.aborted && this.state === w && this.authorised;
  }

  observeBudget(kind, key, id) {
    const budget = this.workBudget;
    if (!budget) return;
    const row = this.work.metrics?.observation?.(this.state.id,kind,key,id);
    return budget.observe(row);
  }

  async advance(w, review, record, signal) {
    const revision = this.h.revision();
    try {
      await Promise.all([this.set('continuing'), this.h.stores.chat.flush()]);
      if (!this.current(w,signal) || !this.runUntilComplete || w.stage !== 'continuing') return;
      if (revision !== this.h.revision() || this.chat.entries.at(-1) !== review)
        return this.pause('Conversation changed before the next task.');
      if (!this.onContinuation) throw Error('Work unavailable.');
      await this.onContinuation({id:w.id,reviewId:review.id,taskId:record.id});
    } catch {
      if (!signal.aborted && this.state === w) this.pause('Could not start the next milestone. Check the plan and linked Work session.');
    }
  }

  async review(signal) {
    const w = this.state;
    const record = this.history.find(w.task);
    const recovery = this.recovery;
    this.recovery = undefined;
    const entry = this.work.entries.find(e => e.taskId === w.task);
    const next = transitions.startReview(w,record,{hasEntry:!!entry,recovering:!!recovery,reviewed:this.lastReview(w)});
    if (!next) return;
    if ('reason' in next) return this.pause(next.reason);
    let activity;
    if (w.project) {
      try {
        this.logWork(w,record);
        const history = this.plans.check(w.project).activity;
        activity = recentActivity(history,record.summary);
      } catch { return this.planConflict(); }
    }
    const revision = this.h.revision();
    this.revision = revision;
    await Promise.all([this.set(next.stage), this.h.stores.codex.flush(), this.history.save()]);
    if (!this.current(w,signal)) return;
    const spent = this.observeBudget('codex','task',record.id);
    if (spent) return this.pause(spent);
    const check = await this.reviewer.assess(w,entry,record.summary,signal);
    if (!this.current(w,signal) || !check) return;
    const checkSpent = check.checkId === undefined ? this.workBudget?.exhausted() : this.observeBudget('check','checkId',check.checkId);
    if (checkSpent) return this.pause(checkSpent);
    const checked = transitions.afterCheck(w,this.authorised,check.question);
    if (!checked) return;
    if ('reason' in checked) return this.pause(checked.reason);
    w.review = randomUUID();
    await this.set(checked.stage);
    if (!this.current(w,signal)) return;
    if (revision !== this.h.revision() || this.chat.active || this.work.active || this.h.pending || this.h.preview)
      return this.pause('Conversation changed. Review before retrying.');
    const exhausted = this.workBudget?.exhausted();
    if (exhausted) return this.pause(exhausted);
    const previousPair = {model:record.model,effort:record.effort};
    const correctionOptions = this.correctionOptions?.().filter(({model,effort}) =>
      model !== previousPair.model || effort !== previousPair.effort);
    const context = {entry,summary:record.summary,activity,recovery,check,localReview:this.localReview,
      correctionOptions,previousPair};
    if (!this.reviewer.start(w,context,review => this.reviewed(w,review,record,signal)))
      this.pause('Guide is unavailable.');
  }

  async reviewed(w,review,record,signal) {
    if (this.state !== w || signal.aborted) return;
    const result = transitions.reviewResult(w,review,!!this.git);
    if (!result) return;
    if ('reason' in result) return this.pause(result.reason);
    try { saveReview(this.plans,w,review); }
    catch { return this.planConflict(); }

    if (w.plan && review.decision === 'complete') this.chat.metrics?.completedPlan?.(review.id);
    let commitError;
    if (result.commit) {
      const git = this.git;
      const revision = this.h.revision();
      const current = () => this.current(w,signal) && this.git === git && w.stage === 'committing' &&
        !this.work.active && !this.chat.active && this.h.revision() === revision;
      try {
        await this.set('committing');
        if (!this.current(w,signal)) return;
        const title = w.plan.completed.at(-1).title;
        w.lastCommit = await git.commitReviewed({title,task:record.id,project:w.project},current);
      } catch (error) {
        commitError = 'Plan saved. Check Git status and history before continuing. ' + (error instanceof Error ? error.message : '');
      }
      if (signal.aborted || this.state !== w) return;
    }
    const outcome = transitions.afterReview(w,review,{runUntilComplete:this.runUntilComplete,commitError});
    if (!outcome) return;
    if (outcome.stage === 'paused') return this.pause(outcome.reason);
    if (outcome.stage === 'continuing') {
      const spent = this.observeBudget('chat','turn',review.id);
      if (spent) return this.pause(spent);
      return void this.advance(w,review,record,signal);
    }
    this.runUntilComplete = false;
    this.workFallback = undefined;
    this.workBudget = undefined;
    this.localReview = false;
    this.git = undefined;
    if (outcome.stage === 'complete') this.authorised = false;
    this.set(outcome.stage,outcome.reason);
  }
}

module.exports = {WorkflowCoordinator};
