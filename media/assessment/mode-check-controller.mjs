export class ModeCheckController {
  constructor(post, nextRequestId) {
    this.post = post;
    this.nextRequestId = nextRequestId;
  }

  update(context) {
    const key = context && JSON.stringify(context);
    if (this.key === key) return;
    this.key = key;
    clearTimeout(this.timer);
    if (this.pending) this.post({type:'assessmentCancel', ...this.pending});
    this.pending = undefined;
    this.suggestion = undefined;
    this.unavailable = false;
    if (!context) return;
    this.timer = setTimeout(() => {
      const request = {requestId:this.nextRequestId(), checkId:crypto.randomUUID()};
      this.pending = request;
      this.post({type:'modeCheckRequest', ...request, draft:context.draft, mode:context.mode});
    }, 1000);
  }

  receive(data) {
    if (!this.pending || this.pending.requestId !== data.requestId || this.pending.checkId !== data.checkId) return false;
    this.pending = undefined;
    this.suggestion = data.suggestion;
    this.unavailable = data.unavailable === true;
    return true;
  }
}
