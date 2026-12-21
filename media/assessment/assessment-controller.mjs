import { assessDraft, explain } from './assessment.mjs';

export class AssessmentController {
  constructor(postMessage, nextRequestId) {
    this.postMessage = postMessage;
    this.nextRequestId = nextRequestId;
  }

  assess(context, signal, trigger, useModel, attachment, localProvider, localModel) {
    const started = Date.now();
    this.checkId = undefined;
    this.error = '';
    this.result = undefined;
    const { draft, mode } = context;
    if (signal.aborted) return null;
    if (useModel && draft.length > 32000) {
      this.error = 'too-long';
      return null;
    }
    // Request numbers restart when the sidebar reloads. Usage can outlive that sidebar.
    const checkId = crypto.randomUUID();
    this.checkId = checkId;
    if (!useModel) {
      let advice = assessDraft(context);
      // Only substitute a single, explicit task for a short reference. A transcript
      // can contain competing proposals that local rules cannot disambiguate.
      if (!advice && attachment?.format === 'brief' &&
          /^(?:please )?(?:go ahead|do (?:it|that)|implement (?:it|this|that))[.!]?$/i.test(draft.trim()) &&
          /^[^\n.!?]{1,300}[.!?]?$/.test(attachment.text.trim())) {
        advice = assessDraft({ ...context, draft: attachment.text });
        if (advice) this.result = { contextSource: attachment.source };
      }
      advice = explain(advice, context);
      this.postMessage({
        type: 'assessmentLocal', mode, trigger, requestId: this.nextRequestId?.(), checkId,
        elapsedMs: Date.now() - started, effort: advice?.effort,
        outcome: advice?.question ? 'clarification' : advice ? 'recommendation' : 'no-suggestion',
      });
      return advice;
    }
    return new Promise(resolve => {
      const requestId = this.nextRequestId();
      const finish = advice => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        this.pending = undefined;
        const model = advice?.modelId && advice.modelId !== context.model.id
          ? context.candidateModels?.find(model => model.id === advice.modelId) : context.model;
        resolve(model ? explain(advice, {...context, model}) : null);
      };
      const abort = () => {
        finish(null);
        this.postMessage({ type: 'assessmentCancel', requestId, checkId });
      };
      const timeout = setTimeout(() => {
        this.error = 'timeout';
        finish(null);
        this.postMessage({ type: 'assessmentCancel', requestId, checkId, reason: 'timeout' });
      }, 50000);
      signal.addEventListener('abort', abort, { once: true });
      this.pending = { requestId, finish };
      this.postMessage({ type: 'assessmentRequest', requestId, checkId, draft, mode, trigger,
        ...(context.modelOverride && {targetModelId:context.model.id}),
        ...(localProvider && { localProvider, localModel }),
        ...(attachment && { attachmentId: attachment.id }) });
    });
  }

  receive(data) {
    if (!this.pending || this.pending.requestId !== data.requestId || this.checkId !== data.checkId) return false;
    this.error = data.cancelled ? 'cancelled' : data.error ?? '';
    this.result = data.result;
    this.pending.finish(data.result?.advice ?? null);
    return true;
  }
}
