const {activityCounts,verificationEvidence} = require('./task-result.cjs');
const { randomUUID } = require('node:crypto');
const key = 'usage.local.v1';
const retention = 30 * 86400000;
/** @param {unknown} n @returns {n is number} */
const count = n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
// Automatic reviews use host counters. Sidebar checks outlive the webview's request counter.
const checkUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const efforts = new Set(['none','minimal','low','medium','high','xhigh','max']);
const tokenFields = ['input','cached','output','reasoning','total'];

function responseUsage(usage) {
  if (!usage) return;
  return {input:usage.input_tokens, cached:usage.input_tokens_details?.cached_tokens,
    output:usage.output_tokens, reasoning:usage.output_tokens_details?.reasoning_tokens, total:usage.total_tokens};
}

function difference(before, after) {
  if (!before || !after) return;
  const fields = ['inputTokens','cachedInputTokens','outputTokens','reasoningOutputTokens','totalTokens'];
  if (fields.some(k => !count(before[k]) || !count(after[k]) || before[k] > after[k])) return;
  return Object.fromEntries(fields.map((k,i) => [tokenFields[i], after[k]-before[k]]));
}

// Construct records from an allowlist. No request, activity, response or error objects are saved.
class Metrics {
  /** @type {(() => Promise<unknown>) | undefined} */
  readAllowance;
  /** @type {(() => string) | undefined} */
  readRevision;

  /** @param {Partial<Pick<Metrics, 'readAllowance'|'readRevision'>>} [options] */
  constructor(storage, notify, warn, options = {}) {
    const { readAllowance, readRevision } = options;
    this.storage = storage;
    this.notify = data => { try { notify(data); } catch { warn(); } };
    this.warn = warn;
    this.readAllowance = readAllowance;
    this.readRevision = readRevision;
    this.tail = Promise.resolve();
    this.session = randomUUID();
    const saved = storage.get(key);
    this.persist = !!saved;
    this.rows = Array.isArray(saved?.rows) ? saved.rows : [];
    this.prune();
  }

  prune() {
    const length = this.rows.length;
    this.rows = this.rows.filter(row => row.end > Date.now()-retention).slice(-2000);
    if (this.rows.length !== length) this.save();
  }

  save() {
    const value = this.persist ? {rows:structuredClone(this.rows)} : undefined;
    this.tail = this.tail.then(() => this.storage.update(key,value)).catch(this.warn);
    return this.tail;
  }

  update() {
    this.prune();
    if (this.persist) void this.save();
    this.notify(this.snapshot());
  }

  snapshot() {
    return {type:'usageState', persist:this.persist, session:this.session, rows:this.rows};
  }

  handle(message) {
    this.prune();
    if (message.action === 'retain' && typeof message.enabled === 'boolean') {
      this.persist = message.enabled;
      if (!this.persist) this.rows = this.rows.filter(r => r.session === this.session);
      void this.save();
    }
    if (message.action === 'clear') return this.clear();
    if (message.action === 'rate' && ['met','unmet','unknown'].includes(message.rating)) {
      const row = this.rows.find(r => r.id === message.id && r.kind === 'codex');
      if (row) { row.rating = message.rating; this.update(); return; }
    }
    this.notify(this.snapshot());
  }

  clear() {
    this.rows = [];
    this.notify(this.snapshot());
    return this.save();
  }

  completedPlan(turn) {
    const row = this.rows.find(r => r.kind === 'chat' && r.turn === turn && r.step);
    if (!row) return;
    row.planComplete = true;
    this.update();
  }

  async sample(row, request) {
    try {
      const window = await request;
      if (!this.rows.includes(row) || window?.windowDurationMins !== 10080 ||
          !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100 ||
          !count(window.resetsAt) || window.resetsAt * 1000 <= row.start) return;
      row.weekly = {used:window.usedPercent, reset:window.resetsAt};
      this.update();
    } catch { /* Optional account telemetry cannot affect execution. */ }
  }

  resolveTask(task,entry) {
    const row = this.rows.find(r => r.task === task && r.status === 'unknown');
    if (!row) return;
    row.status = entry.status;
    row.recovered = true;
    const {commands, failures, changes} = activityCounts(entry);
    Object.assign(row, {commands, failures, changes, verification:verificationEvidence(entry).outcome});
    this.update();
  }

  observation(workflow, kind, key, value) {
    return this.rows.findLast(row => row.session === this.session && row.workflow === workflow &&
      row.kind === kind && row[key] === value);
  }

  /**
   * @param {string} kind
   * @param {{start?:number, checkId?:number|string, model?:string, provider?:string, effort?:string,
   *   recommendation?:string, recommendedModel?:string, status?:string, usage?:(Record<string,number> | undefined)[], origin?:string,
   *   turn?:string, task?:string, correction?:string, chars?:number, commands?:number,
   *   depth?:string, localReview?:boolean, revision?:string, step?:number, allowance?:Promise<unknown>, workflow?:string, automatic?:boolean, fallback?:boolean, failures?:number, applied?:boolean, changes?:number, toolCalls?:number,
   *   verification?:string, allocationPolicy?:number, allocationReason?:string}} data
   */
  record(kind, {start, checkId, model, provider, effort, recommendation, recommendedModel, status, usage = [], origin, turn, task,
      correction, chars, commands, failures, applied, changes, workflow, automatic, fallback, step, allowance, revision, depth, localReview,
      toolCalls, verification, allocationPolicy, allocationReason}) {
    const end = Date.now();
    const row = {id:randomUUID(), session:this.session, kind, start:count(start) ? Math.min(start,end) : end, end,
      model:typeof model === 'string' && /^[\w.:/-]{1,100}$/.test(model) ? model : undefined,
      checkId:count(checkId) || (typeof checkId === 'string' && checkUuid.test(checkId)) ? checkId : undefined,
      provider, status, effort:effort && efforts.has(effort) ? effort : undefined,
      recommendation:recommendation && efforts.has(recommendation) ? recommendation : undefined,
      recommendedModel:typeof recommendedModel === 'string' && /^[\w.:/-]{1,100}$/.test(recommendedModel) ? recommendedModel : undefined,
      applied:applied === true && effort === recommendation, turn, task, correction:!!correction};
    if (automatic) Object.assign(row,{automatic:true, fallback:!!fallback});
    row.workflow = workflow ?? (correction && this.rows.find(r => r.task === correction)?.workflow)
      ?? (origin && this.rows.find(r => r.turn === origin)?.workflow)
      ?? origin ?? turn ?? row.id;
    for (const [name,value] of Object.entries({chars,commands,failures,changes,toolCalls})) if (count(value)) row[name] = value;
    if (kind === 'codex' && ['observed','reported','failed','unknown'].includes(verification ?? '')) row.verification = verification;
    if (kind === 'codex' && allocationPolicy === 1 && ['escalated','de-escalated','retained'].includes(allocationReason ?? '')) {
      row.allocationPolicy = allocationPolicy;
      row.allocationReason = allocationReason;
    }
    for (const field of tokenFields) {
      if (usage.length && usage.every(u => count(u?.[field]))) row[field] = usage.reduce((n,u) => n+(u?.[field] ?? 0),0);
    }
    if (kind === 'chat' && usage.length > 1) {
      row.responses = usage.map(u=>Object.fromEntries(tokenFields.filter(k=>count(u?.[k])).map(k=>[k,u?.[k]])));
    }
    if (row.checkId !== undefined && kind !== 'check') {
      const check = this.rows.findLast(r => r.session === this.session && r.kind === 'check' && r.checkId === row.checkId);
      if (check) {
        check.workflow = row.workflow;
        row.assessment = {provider:check.provider, elapsed:check.end-check.start};
        if (check.recommendedModel) {
          row.recommendedModel = check.recommendedModel;
          row.applied &&= row.model === row.recommendedModel;
        }
      }
    }
    if (workflow && count(step) && step > 0 && step <= 30) row.step = step;
    if (row.step && kind === 'chat' && automatic && ['focused','full'].includes(depth ?? '')) {
      row.depth = depth;
      if (localReview) row.localReview = true;
    }
    if (row.step && kind === 'codex' && revision && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision))
      row.revision = revision;
    this.rows.push(row);
    if (row.step && kind === 'codex' && allowance) void this.sample(row,allowance);
    if (row.step && kind === 'chat' && automatic) void this.sample(row,this.readAllowance?.());
    this.update();
  }
}
module.exports = {Metrics, responseUsage, difference};
