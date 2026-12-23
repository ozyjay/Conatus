const {asError} = require('../errors.cjs');
const {WorkflowCoordinator} = require('./workflow.cjs');
const {WorkflowStore} = require('./workflow-store.cjs');
const {GuideReview} = require('./guide-review.cjs');

function createWorkflow({storage,warn,handover,history,checker,publish}) {
  const store = new WorkflowStore(storage,warn);
  const reviewer = new GuideReview(handover.sessions.chat,checker);
  return new WorkflowCoordinator({store,handover,history,reviewer,publish});
}

// Only the application can combine a reviewed Work proposal with live automation consent.
class WorkflowApplication {
  /** @param {import('./tasks.cjs').TaskCoordinator} tasks */
  constructor(tasks, options) {
    this.tasks = tasks;
    this.workflow = createWorkflow({...options,handover:tasks.handover,history:tasks.history});
    tasks.onOutcome = ({kind,record}) => this.workflow.finished(record,kind === 'recovered');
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
    this.workflow.validate(automation,proposal.request.share);
    this.tasks.destination(proposal.preview);
    this.tasks.consume(proposal.preview);
    const {sourceId,destinationId} = proposal.preview.attachment;
    const approval = this.workflow.prepare(sourceId,destinationId,automation);
    const outcome = this.tasks.dispatch(proposal,{workflow:approval?.id});
    this.workflow.accepted(outcome.record,approval);
    this.tasks.chat.onChange();
    return outcome;
  }

  async handle(message) {
    try {
      if (message.action === 'review') return this.tasks.review(message.index);
      if (message.action !== 'run') return this.tasks.handle(message);
      await this.run(message);
      this.tasks.handover.post?.({type:'taskAccepted'});
    } catch (error) {
      this.tasks.handover.post?.({type:'taskError',error:asError(error).message});
    }
  }
}

module.exports = {WorkflowApplication,createWorkflow};
