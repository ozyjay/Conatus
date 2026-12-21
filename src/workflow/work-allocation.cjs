const {workEffort} = require('./workflow-effort.cjs');

const levels = ['low', 'medium', 'high'];
const limits = {tokens:10000000, minutes:120, tools:1000};

function validBudget(budget) {
  return !!budget && levels.includes(budget.maxEffort) && Object.entries(limits).every(([key, max]) =>
    Number.isSafeInteger(budget[key]) && budget[key] > 0 && budget[key] <= max);
}

function withinEffortLimit(effort, maxEffort) {
  return levels.includes(effort) && levels.indexOf(effort) <= levels.indexOf(maxEffort);
}

// One reviewed checkpoint can select the model and effort of the next turn.
/** @param {{id:string,efforts:string[]}} [highModel] */
function allocateWork(title, model, previous, evidence, maxEffort, highModel = undefined) {
  if (!evidence || evidence.outcome === 'failed' || evidence.outcome === 'unknown' ||
      evidence.otherFailure || evidence.unconfirmed || evidence.checks.some(check => check.outcome !== 'observed'))
    throw Error('Work verification is inconclusive. Review the next milestone before dispatch.');
  const {recommendation} = workEffort(title, model, previous);
  if (!recommendation) throw Error('The next milestone needs an effort decision. Review it before dispatch.');
  const earlier = levels.indexOf(previous);
  let required = levels.indexOf(recommendation);
  // A reported pass or a successful rerun is insufficient to reduce effort.
  if (required < earlier && (evidence.outcome !== 'observed' || evidence.counts.failures)) required = earlier;
  const effort = levels[required];
  const target = effort === 'high' && highModel ? highModel : model;
  if (required > levels.indexOf(maxEffort) || !target.efforts.includes(effort))
    throw Error('The next milestone needs effort outside the approved or supported range. Review it before dispatch.');
  const allocationReason = required > earlier ? 'escalated' : required < earlier ? 'de-escalated' : 'retained';
  return {effort, recommendation, applied:effort === recommendation, allocationPolicy:1, allocationReason,
    ...(highModel && {modelId:target.id,baseModelId:model.id})};
}

// Limits apply at request boundaries. The provider reports usage when an
// operation ends, so an in-flight operation may cross a limit.
class WorkBudget {
  constructor(limits, start = Date.now()) {
    this.limits = {...limits};
    this.start = start;
    this.tokens = 0;
    this.tools = 0;
    this.recorded = new Set();
  }

  observe(row) {
    if (!row || typeof row.id !== 'string' || !['total','toolCalls'].every(key => Number.isSafeInteger(row[key]) && row[key] >= 0))
      return 'Allocation usage is unavailable. Review the plan before continuing.';
    if (!this.recorded.has(row.id)) {
      this.recorded.add(row.id);
      this.tokens += row.total;
      this.tools += row.toolCalls;
    }
    return this.exhausted();
  }

  exhausted(now = Date.now()) {
    if (this.tokens >= this.limits.tokens) return 'The allocation token budget has been reached.';
    if (this.tools >= this.limits.tools) return 'The allocation tool-call budget has been reached.';
    if (now - this.start >= this.limits.minutes * 60000) return 'The allocation time budget has been reached.';
  }
}

module.exports = {allocateWork, validBudget, withinEffortLimit, WorkBudget};
