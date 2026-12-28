import { assessmentInputs, draftContext } from './draft-context.mjs';

export function createDraftController({ composer, sessions, checks, handover, nextRequestId, post, workMode = () => '' }) {
  function currentDraft(draft = composer.draft) {
    return draftContext(draft, handover.attachment);
  }

  function assess(context, signal) {
    const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
    if (context.mode === 'chat' ? changingChatModel : changingCodexModel) return;
    const draft = currentDraft(context.draft);
    const inputs = assessmentInputs(draft, context, chat, codex, !!composer.correction);
    return checks.assess(inputs, signal, composer.assessmentTrigger,
      assessment.enabled, draft.attachment, assessment.localProvider, assessment.modelId);
  }

  function suggestGuide() {
    if (composer.mode !== 'codex' || workMode() || !sessions.assessment.chatModel?.id) return;
    const draft = composer.draft.trim().replace(/ {2,}/g, ' ').replace(/^(?:(?:okay|ok|so|right)[, ]+)+/i, '');
    if (!/^(?:what(?:['’]s| is) next(?: to (?:implement|build))?|what should (?:we|i) (?:implement|build|work on) next)[?.!]*$/i.test(draft)) return;
    const {history} = assessmentInputs(currentDraft(), {mode:'chat', model:{}}, sessions.chat, sessions.codex, false);
    const reply = history[0]?.assistant.slice(-2000) ?? '';
    if (/\bnext (?:milestone|step|priority|phase|implementation step)\s*(?:is\b|will be\b|[:—–])[\s*]+\S/i.test(reply)) {
      return {mode:'chat', reason:'The recent conversation identifies a next step. Guide can discuss that priority before you decide whether to implement it.'};
    }
  }

  function linkCorrection(id) {
    if (composer.mode !== 'chat' || !sessions.chat.tasks?.some(task => task.id === id)) return false;
    composer.setCorrection(id);
    return true;
  }

  function canSend() {
    if ((!composer.draft.trim() && !composer.images.length) || composer.pendingSubmission) return false;
    const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
    const behaviour = composer.mode === 'codex' ? workMode() : '';
    return composer.mode === 'codex'
      ? !!codex.model && !codex.busy && !codex.goalChanging && codex.goal?.status !== 'active' &&
        !codex.needsLogin && !changingCodexModel &&
        (behaviour !== 'plan' || codex.planAvailable) && (behaviour !== 'goal' ||
          (codex.goalAvailable && !!composer.draft.trim() && [...composer.draft.trim()].length <= 4000 &&
            !composer.images.length && !handover.attachment))
      : !!assessment.chatModel && !chat.busy && !changingChatModel;
  }

  function send() {
    if (!canSend()) return false;
    const submission = composer.prepareSubmission(nextRequestId(), currentDraft().submission);
    if (!submission) return false;
    const { turn, requestId, attachmentId, correction, images } = submission;
    const behaviour = turn.mode === 'codex' ? workMode() : '';
    post({
      type: turn.mode === 'codex' ? 'codexSend' : 'chatSend',
      ...(behaviour && {workMode:behaviour}),
      ...(attachmentId && { attachmentId }),
      ...(images.length && { images:images.map(image => image.url) }),
      modelId: turn.modelId,
      ...(turn.baseModelId !== undefined && {baseModelId:turn.baseModelId}),
      requestId,
      ...(correction && { correction: correction.id }),
      ...(composer.advice?.effort && {
        recommendation: composer.advice.effort, applied: composer.applied, checkId: checks.checkId,
      }),
      draft: turn.draft,
      effort: turn.effort,
      ...(turn.responseLength && {responseLength:turn.responseLength}),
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

  return { assess, suggestGuide, linkCorrection, canSend, send, acknowledge };
}
