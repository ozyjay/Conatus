import { approvalMilestone, assessmentInputs, draftContext } from './draft-context.mjs';

export function createDraftController({ composer, sessions, checks, handover, nextRequestId, post }) {
  let nextMilestone = '';

  function currentDraft(draft = composer.draft) {
    return draftContext(draft, nextMilestone, handover.attachment);
  }

  function updateWorkflow(data) {
    const previous = currentDraft().milestone;
    nextMilestone = approvalMilestone(data);
    if (previous !== currentDraft().milestone) composer.scheduleAssessment();
  }

  function assess(context, signal) {
    const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
    if (context.mode === 'chat' ? changingChatModel : changingCodexModel) return;
    const draft = currentDraft(context.draft);
    const inputs = assessmentInputs(draft, context, chat, codex, !!composer.correction);
    return checks.assess(inputs, signal, composer.assessmentTrigger,
      assessment.enabled, draft.attachment, assessment.localProvider, assessment.modelId);
  }

  function linkCorrection(id) {
    if (composer.mode !== 'chat' || !sessions.chat.tasks?.some(task => task.id === id)) return false;
    composer.setCorrection(id);
    return true;
  }

  function canSend() {
    if (!composer.draft.trim() || composer.pendingSubmission) return false;
    const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
    return composer.mode === 'codex'
      ? !!codex.model && !codex.busy && !codex.needsLogin && !changingCodexModel
      : !!assessment.chatModel && !chat.busy && !changingChatModel;
  }

  function send() {
    if (!canSend()) return false;
    const submission = composer.prepareSubmission(nextRequestId(), currentDraft().submission);
    if (!submission) return false;
    const { turn, requestId, attachmentId, correction } = submission;
    post({
      type: turn.mode === 'codex' ? 'codexSend' : 'chatSend',
      ...(attachmentId && { attachmentId }),
      modelId: turn.modelId,
      ...(turn.baseModelId !== undefined && {baseModelId:turn.baseModelId}),
      requestId,
      ...(correction && { correction: correction.id }),
      ...(composer.advice?.effort && {
        recommendation: composer.advice.effort, applied: composer.applied, checkId: checks.checkId,
      }),
      draft: turn.draft,
      effort: turn.effort,
    });
    return true;
  }

  function acknowledge({ requestId, accepted }) {
    const submission = composer.pendingSubmission;
    if (!submission || submission.requestId !== requestId) return false;
    const consumed = accepted && !!submission.attachmentId && handover.pending?.id === submission.attachmentId;
    if (consumed) handover.attachment = undefined;
    composer.finishSubmission(accepted, consumed);
    return true;
  }

  return { get milestone() { return currentDraft().milestone; }, updateWorkflow, assess, linkCorrection, canSend, send, acknowledge };
}
