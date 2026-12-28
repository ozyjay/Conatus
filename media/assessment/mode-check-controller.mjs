import { automaticDraftKey } from './automatic-draft-key.mjs';

export class ModeCheckController {
  constructor(post, nextRequestId) {
    this.post = post;
    this.nextRequestId = nextRequestId;
  }

  update(context) {
    this.context = context;
    const draftKey = context && automaticDraftKey(context.draft);
    const key = context && JSON.stringify({...context, draft:draftKey});
    if (this.key === key) return;
    this.key = key;
    const accepted = this.accepted && draftKey === this.accepted.draft && context?.mode === this.accepted.mode;
    this.accepted = accepted ? this.accepted : undefined;
    clearTimeout(this.timer);
    if (this.pending) this.post({type:'assessmentCancel', ...this.pending});
    this.pending = undefined;
    this.suggestion = accepted ? undefined : context?.localSuggestion;
    this.unavailable = false;
    this.checking = !!context?.checker && !this.suggestion && !accepted;
    if (!this.checking) return;
    this.timer = setTimeout(() => {
      const request = {requestId:this.nextRequestId(), checkId:crypto.randomUUID()};
      this.pending = request;
      this.post({type:'modeCheckRequest', ...request, draft:this.context.draft, mode:this.context.mode});
    }, 1000);
  }

  accept(draft, mode) {
    this.accepted = {draft:automaticDraftKey(draft), mode};
  }

  keepMode() {
    this.suggestion = undefined;
  }

  receive(data) {
    if (!this.pending || this.pending.requestId !== data.requestId || this.pending.checkId !== data.checkId) return false;
    this.pending = undefined;
    this.checking = false;
    this.suggestion = data.suggestion;
    this.unavailable = data.unavailable === true;
    return true;
  }
}
