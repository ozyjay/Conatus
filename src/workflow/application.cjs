const {workEffort} = require('./workflow-effort.cjs');
const {allocateWork, withinEffortLimit} = require('./work-allocation.cjs');
const {asError} = require('../errors.cjs');
const {WorkflowCoordinator} = require('./workflow.cjs');
const {WorkflowStore} = require('./workflow-store.cjs');
const {GuideReview} = require('./guide-review.cjs');
const {MilestoneGit} = require('./milestone-git.cjs');
const {verificationEvidence} = require('../usage/verification.cjs');

function createWorkflow({storage,warn,handover,history,checker,publish,
    plans = /** @type {import('./project-plans.cjs').ProjectPlans | undefined} */ (undefined)}) {
  const store = new WorkflowStore(storage,plans,warn);
  const reviewer = new GuideReview(handover.sessions.chat,checker,verificationEvidence);
  return new WorkflowCoordinator({store,plans,warn,handover,history,reviewer,publish,verify:verificationEvidence});
}

// Only the application can combine a reviewed Work proposal with live automation consent.
class WorkflowApplication {
  /** @param {import('./tasks.cjs').TaskCoordinator} tasks */
  constructor(tasks, options) {
    this.tasks = tasks;
    this.workflow = createWorkflow({...options,handover:tasks.handover,history:tasks.history});
    this.dirtyWorkspace = options.dirtyWorkspace ?? (() => false);
    this.highWorkModel = options.highWorkModel;
    this.workflow.correctionOptions = () => {
      if (!this.highWorkModel) return [];
      const base = tasks.codex.model;
      const high = tasks.codex.draftModel(this.highWorkModel);
      return [
        ...(base?.efforts ?? []).filter(effort => ['low','medium'].includes(effort))
          .map(effort => ({model:base.id,effort})),
        ...(high?.efforts.includes('high') ? [{model:high.id,effort:'high'}] : []),
      ];
    };
    tasks.onOutcome = ({kind,record}) => this.workflow.finished(record,kind === 'recovered');
    this.workflow.onContinuation = request => this.continuePlan(request);
  }

  checkpoint(entry) {
    const workflow = this.workflow;
    const w = workflow.state;
    if (!w?.project || w.unavailable || !w.plan?.pending.length || !workflow.matches(w) ||
        !['paused','approval'].includes(w.stage) || !entry?.proposal || entry.dismissed ||
        entry !== workflow.lastReview(w) || workflow.followUps(w).length ||
        this.tasks.handover.link('chat')?.codex !== w.codex) return;
    const {plan} = w;
    const finding = item => item && ({title:item.title,evidence:item.evidence.slice(0,600),
      documentation:item.documentation.slice(0,600)});
    const text = JSON.stringify({file:w.project.name,goal:w.goal,decisions:plan.notes,
      completed:plan.completed.length,latest:finding(plan.completed.at(-1)),
      outstanding:finding(plan.last),current:plan.pending[0]});
    return {workflow:w.id,task:w.task,hash:w.project.hash,text};
  }

  review(index) {
    const entry = this.tasks.chat.entries[index];
    this.tasks.review(index,this.workflow.projectFor(entry),this.checkpoint(entry));
  }

  async run(message) {
    let proposal = this.tasks.proposal(message);
    const {preview,request} = proposal;
    if (request.modelId !== undefined) {
      const supported = await this.tasks.codex.refreshDraftModel(request.modelId, request.effort, preview.model.id).catch(() => false);
      if (!supported) throw Error('The selected model and effort are unavailable. Review the selection and try again.');
      proposal = this.tasks.proposal(message);
    }
    const {automation} = message;
    if (automation?.workBudget && !withinEffortLimit(request.effort, automation.workBudget.maxEffort))
      throw Error('Choose an initial Work effort within the approved effort limit.');
    const source = automation && this.workflow.projectFor(this.tasks.chat.entries[preview.index]);
    const validate = () => {
      const {checkpoint,attachment} = preview;
      if (!checkpoint) return this.workflow.validate(automation,request.share,attachment.destinationId,source);
      const current = this.checkpoint(this.tasks.chat.entries[preview.index]);
      if (!automation || source || !current || current.workflow !== checkpoint.workflow ||
          current.task !== checkpoint.task || current.hash !== checkpoint.hash || current.text !== checkpoint.text ||
          this.tasks.handover.stores.codex.records.has(attachment.destinationId))
        throw Error('Review the saved plan again before starting a new conversation.');
      return this.workflow.validate(automation,request.share,this.workflow.state.codex);
    };
    let previous = validate();
    let git;
    if (automation?.commitMilestones) {
      git = await MilestoneGit.open(preview.cwd,this.workflow.plans,this.dirtyWorkspace);
      if (!git || !this.tasks.valid(preview)) throw Error('Proposal changed. Review the task again.');
      proposal = this.tasks.proposal(message);
      previous = validate();
    }
    this.tasks.consume(preview);
    return this.dispatch(proposal,automation,previous,git);
  }

  async continuePlan({id,reviewId,taskId}) {
    const {workflow,tasks} = this;
    const w = workflow.state;
    const previous = tasks.history.find(taskId);
    const current = () => workflow.state === w && workflow.authorised && workflow.runUntilComplete &&
      w?.stage === 'continuing' && w.id === id && w.task === taskId && w.review === reviewId && previous?.state === 'completed';
    if (!current()) throw Error('Milestone approval changed.');
    const continuation = () => tasks.continuation({chat:w.chat,codex:w.codex,draft:w.plan.pending[0],reviewId},previous);
    let proposal = continuation();
    const budget = workflow.workBudget;
    if (budget) {
      const exhausted = budget.exhausted();
      if (exhausted) return workflow.pause(exhausted);
      const entry = tasks.codex.entries.find(item => item.taskId === previous.id);
      const evidence = entry && verificationEvidence(entry);
      try {
        const base = this.highWorkModel ? tasks.codex.model : proposal.preview.model;
        const high = this.highWorkModel && tasks.codex.draftModel(this.highWorkModel);
        if (!base || this.highWorkModel && !high) throw Error('The approved Work models are unavailable. Review the next milestone.');
        const selection = allocateWork(w.plan.pending[0],base,previous.effort,evidence,budget.limits.maxEffort,high);
        if (selection.modelId !== undefined) {
          if (selection.modelId !== previous.model && evidence?.outcome !== 'observed')
            throw Error('A Work model change needs observed verification. Review the next milestone.');
          const revision = tasks.handover.revision();
          const available = await tasks.codex.refreshDraftModel(selection.modelId,selection.effort,base.id);
          if (!current()) return;
          if (revision !== tasks.handover.revision()) throw Error('Conversation changed before the next task.');
          if (!available) throw Error('The approved Work model and effort are unavailable. Review the next milestone.');
          const spent = budget.exhausted();
          if (spent) return workflow.pause(spent);
          proposal = continuation();
        }
        Object.assign(proposal.request,selection);
      } catch (error) {
        if (current()) workflow.pause(asError(error).message);
        return;
      }
    } else if (workflow.workFallback !== undefined) {
      Object.assign(proposal.request,workEffort(w.plan.pending[0],proposal.preview.model,workflow.workFallback));
    }
    const automation = {goal:w.goal,plan:w.plan,adaptive:w.adaptive,effort:w.effort,
      ...(workflow.localReview && {localReview:true}),
      ...(workflow.workFallback !== undefined && {adaptiveWork:true}),
      ...(budget && {workBudget:budget.limits}),
      planTask:w.task,version:workflow.version,runUntilComplete:true,commitMilestones:workflow.git ? true : undefined};
    workflow.validate(automation,true,w.codex);
    this.dispatch(proposal,automation,w,workflow.git);
  }

  dispatch(proposal,automation,previous,git) {
    const {tasks,workflow} = this;
    // Reject a stale destination before writing the plan.
    tasks.destination(proposal.preview);
    const {sourceId,destinationId} = proposal.preview.attachment;
    const approval = workflow.prepare(sourceId,destinationId,automation,previous,git);
    const planFile = approval?.prepared.project?.name;
    const plan = approval?.prepared.plan;
    const outcome = tasks.dispatch(proposal,{step:plan && plan.completed.length + 1,workflow:approval?.id,planFile,milestone:automation?.plan?.pending[0],
      recordPatch:git?.beginTask(proposal.request.id,planFile)});
    workflow.accepted(outcome.record,approval);
    tasks.chat.onChange();
    return outcome;
  }

  async handle(message) {
    try {
      if (message.action === 'review') return this.review(message.index);
      if (message.action !== 'run') return this.tasks.handle(message);
      await this.run(message);
      this.tasks.handover.post?.({type:'taskAccepted'});
    } catch (error) {
      this.tasks.handover.post?.({type:'taskError',error:asError(error).message});
    }
  }
}

module.exports = {WorkflowApplication,createWorkflow};
