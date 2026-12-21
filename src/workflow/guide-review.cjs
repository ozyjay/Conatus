const {recentAssessmentHistory} = require('../assessment/assessment-history.cjs');
const {assessmentPrompt,reviewEffort,reviewScope} = require('./workflow-effort.cjs');
const {reviewPrompt,reviewReply,parseReview,verifyDocument} = require('./workflow-review.cjs');

// Execute one Guide review without granting consent or advancing workflow state.
class GuideReview {
  check = Number.MAX_SAFE_INTEGER;

  constructor(chat, checker, verify) {
    this.chat = chat;
    this.checker = checker;
    this.verify = verify;
  }

  settings() {
    const checker = this.checker();
    return {checker:checker?.provider ?? 'rules',checkModel:checker?.model};
  }

  async assess(w, entry, summary, signal) {
    const model = this.chat.connection.chatModel;
    if (!w.adaptive) return {checkId:undefined,...reviewEffort(w,model,undefined)};
    const checker = this.checker();
    const start = Date.now(), checkId = this.check--;
    const usage = [];
    const {draft,fitsChecker,rulesInstructions} = assessmentPrompt(w,entry.draft,summary);
    const input = {mode:'chat',draft,access:this.chat.access,allowedEfforts:model.efforts,
      history:recentAssessmentHistory(this.chat.entries),onUsage:u => usage.push(u)};
    let advice;
    try {
      if (checker && !fitsChecker) advice = null;
      else if (checker) advice = (await checker.assess(input, AbortSignal.any([signal,AbortSignal.timeout(45000)])))?.advice;
      else {
        const {assessReview} = await import('../../media/assessment/assessment.mjs');
        advice = assessReview({goal:w.goal,instructions:rulesInstructions,verification:this.verify(entry),model,access:input.access});
      }
    } catch { /* An unavailable checker falls back to the confirmed effort. */ }
    if (signal.aborted) return;
    const choice = reviewEffort(w,model,advice);
    this.chat.metrics?.record('check',{start,checkId,provider:checker?.provider ?? 'rules',model:checker?.model,
      workflow:w.id, automatic:true, usage:checker ? usage : [{total:0}], toolCalls:0,
      recommendation:choice.recommendation, status:choice.status});
    return {checkId,...choice};
  }

  start(w, {entry,summary,activity,recovery,check,localReview = false,correctionOptions = [],previousPair = undefined}, onReviewed) {
    const {fallback,applied,effort} = check;
    const review = {through:recovery?.through,status:'',decision:'',id:w.review,reviewTask:w.task,draft:'Review progress towards ' + w.goal,reply:'',fallback};
    const scope = w.plan && reviewScope(w,entry,this.verify(entry),recovery);
    const checker = localReview && scope?.local && this.chat.access.files && this.checker();
    const local = checker?.verify && ['apple','ollama'].includes(checker.provider);
    const plan = w.plan && {...w.plan,focus:scope?.file,activity:scope ? activity?.slice(-1000) : activity};
    const options = {depth:scope ? 'focused' : 'full',
      ...(local && {localReview:(research, signal, onUsage)=>verifyDocument(checker,scope.file,w,entry,summary,research,signal,onUsage),
        localModel:checker.model,localProvider:checker.provider}),
      step:w.plan && w.plan.completed.length + 1,workflow:w.id,automatic:true,fallback,checkId:check.checkId,recommendation:check.recommendation,
      applied, reviewPrompt:reviewPrompt(w.goal,entry.draft,summary,plan,recovery,correctionOptions,previousPair),
      ...(plan && this.chat.connection.local && {reviewReply:reviewReply(w.plan,!!recovery,correctionOptions)}),
      parseReview:entry => { entry.error = parseReview(entry,w.plan,!!recovery,correctionOptions) ?? ''; },
      onReviewed:() => onReviewed(review)};
    return this.chat.start(review,effort,false,options);
  }
}

module.exports = {GuideReview};
