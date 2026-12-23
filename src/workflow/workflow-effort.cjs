function supported(model, effort) {
  return model && (model.efforts.length ? model.efforts.includes(effort) : effort === '');
}

function assessmentPrompt({goal}, instructions, summary) {
  const draft = 'Review the implementation against the goal and determine the next step.\n' +
    JSON.stringify({goal, instructions, result:summary});
  return {draft, fitsChecker:draft.length <= 32000,
    rulesInstructions:instructions};
}

// The confirmed effort remains the default for this review. Never change the composer.
function reviewEffort({adaptive,effort}, model, advice) {
  const recommendation = adaptive && advice?.effort && supported(model,advice.effort) ? advice.effort : undefined;
  const question = adaptive ? advice?.question : undefined;
  const status = !adaptive ? 'fixed' : question ? 'clarification' : recommendation ? 'recommendation' : 'fallback';
  return {status, question, recommendation, fallback:status === 'fallback',
    applied:status === 'recommendation', effort:recommendation ?? effort};
}

module.exports = {supported, assessmentPrompt, reviewEffort};
