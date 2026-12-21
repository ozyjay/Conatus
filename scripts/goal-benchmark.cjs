// Copy this file alone to the machine running the standalone Codex goal.
// Stream one explicitly selected rollout. Never print prompts or tool output.
const fs = require('node:fs');
const {createInterface} = require('node:readline');
const {createHash} = require('node:crypto');

const fields = ['input','cached','output','total'];
const count = n => Number.isSafeInteger(n) && n >= 0;
function valid(row) {
  return fields.every(k => count(row[k])) && row.cached <= row.input && row.input + row.output === row.total;
}

function usageOf(u) {
  const row = {input:u?.input_tokens,cached:u?.cached_input_tokens,output:u?.output_tokens,
    total:u?.total_tokens,reasoning:u?.reasoning_output_tokens};
  if (!valid(row) || row.reasoning !== undefined && (!count(row.reasoning) || row.reasoning > row.output))
    throw Error('Incomplete Codex usage.');
  return row;
}

function sumUsage(rows) {
  const sum = k=>rows.reduce((n,r)=>n+r[k],0);
  const result = {input:sum('input'),cached:sum('cached'),output:sum('output'),total:sum('total')};
  if (rows.every(r=>count(r.reasoning))) result.reasoning = rows.reduce((n,r)=>n+r.reasoning,0);
  return result;
}

function same(a,b) {
  return fields.every(k=>a[k] === b[k]);
}

// Audit an exported ledger without treating a different project as a matched benchmark.
function audit(data) {
  const responses = data.response_ledger.filter(r=>r.kind !== 'post_goal_reply');
  const guardians = data.turns.filter(r=>r.role === 'automatic_approval_review');
  if (!responses.length || new Set(responses.map(r=>r.response)).size !== responses.length ||
      new Set(guardians.map(r=>r.turn)).size !== guardians.length) throw Error('Missing or repeated ledger rows.');
  const primary = sumUsage(responses.map(usageOf));
  const approvals = sumUsage(guardians.map(usageOf));
  const combined = sumUsage([primary,approvals]);
  if (!same(primary,usageOf(data.tokens.primary_goal)) || !same(approvals,usageOf(data.tokens.guardians)) ||
      !same(combined,usageOf(data.tokens.combined_goal))) throw Error('Ledger and reported totals differ.');
  return {responses:responses.length,approvalReviews:guardians.length,primary,approvals,combined,
    compaction:sumUsage(responses.filter(r=>r.kind==='compaction').map(usageOf))};
}

async function rollout(file, work = false) {
  const lines = createInterface({input:fs.createReadStream(file),crlfDelay:Infinity});
  let revision, goal, start, current, model, effort, finished;
  let previous = {input:0,cached:0,output:0,total:0};
  const turns = [];
  const seen = new Map();
  let turnId, compacted = false;
  const responses = [], guardians = [];
  let primary = sumUsage([]);
  for await (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { throw Error('Invalid rollout JSON.'); }
    const {type,payload:p} = event;
    const time = Date.parse(event.timestamp);
    if (type === 'session_meta') {
      if (revision || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(p.git?.commit_hash))
        throw Error('A single Git session with a starting revision is required.');
      revision = p.git.commit_hash;
    }
    if (type === 'turn_context') {
      if (typeof p.model !== 'string' || !/^[\w.:-]{1,100}$/.test(p.model)) throw Error('Unrecognised model.');
      model = p.model;
      effort = ['none','minimal','low','medium','high','xhigh','max'].includes(p.effort) ? p.effort : undefined;
    }
    if (type === 'compacted' && start !== undefined) compacted = true;
    if (type === 'token_usage_record') {
      const guardian = p.model === 'codex-auto-review';
      if (!p.response_id || !turnId || start === undefined ||
          (guardian ? p.root_turn_id : p.turn_id) !== turnId) throw Error('Unlinked response in rollout.');
      const usage = usageOf(p.usage);
      const signature = JSON.stringify([turnId,guardian,usage]);
      if (seen.has(p.response_id)) {
        if (seen.get(p.response_id) !== signature) throw Error('Conflicting response records.');
        continue;
      }
      seen.set(p.response_id,signature);
      const list = guardian ? guardians : responses;
      list.push(usage);
      if (!guardian) primary = sumUsage([primary,usage]);
      if (!guardian && p.turn_token_usage && !same(primary,usageOf(p.turn_token_usage)))
        throw Error('Incomplete response ledger.');
    }
    if (type !== 'event_msg') continue;
    if (p.type === 'thread_goal_updated' && !work) {
      if ((!goal && (turns.length || current)) || (goal && (goal.createdAt !== p.goal.createdAt ||
          goal.objective !== p.goal.objective))) throw Error('Use a fresh thread dedicated to one unchanged goal.');
      goal = p.goal;
    }
    if (p.type === 'task_started') {
      model = effort = undefined;
      if (start !== undefined || finished) throw Error('Overlapping or unrelated turns in rollout.');
      start = time;
      turnId = p.turn_id;
      compacted = false;
      responses.length = guardians.length = 0;
      primary = sumUsage([]);
    }
    if (p.type === 'token_count' && p.info?.total_token_usage && start !== undefined) {
      const u = p.info.total_token_usage;
      current = {input:u.input_tokens,cached:u.cached_input_tokens,output:u.output_tokens,total:u.total_tokens};
      if (!valid(current)) throw Error('Incomplete Codex counters.');
    }
    if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      if (!current || !Number.isFinite(start)) throw Error('Missing usage for a Codex turn.');
      const counters = {input:current.input-previous.input,cached:current.cached-previous.cached,
        output:current.output-previous.output,total:current.total-previous.total};
      const usage = responses.length ? primary : counters;
      if (!valid(counters) || !valid(usage) || !usage.total) throw Error('Missing or reset Codex counters.');
      // Compaction can repeat the previous counter. Accept only a difference
      // explained by a recorded response or by mirrored approval usage.
      const approvals = sumUsage(guardians);
      const matches = candidate=>same(candidate,counters) || same(sumUsage([candidate,approvals]),counters);
      if (!matches(usage) && !(compacted && responses.some(r=>matches(
          Object.fromEntries(fields.map(k=>[k,usage[k]-r[k]]))))))
        throw Error('Response usage does not reconcile with cumulative counters.');
      turns.push({kind:'codex',model,effort,start,end:time,...usage,
        source:responses.length ? 'responses' : 'counters',responses:responses.length,
        ...(compacted && {compacted}),...(!same(usage,counters) && {counters})});
      if (guardians.length) turns.push({kind:'guardian',model:'codex-auto-review',start,end:time,
        responses:guardians.length,...approvals});
      previous = current;
      current = start = undefined;
      finished = ['complete','completed'].includes(goal?.status);
    }
  }
  if (!revision) throw Error('Missing starting revision.');
  if (!turns.length || start !== undefined) throw Error('Wait for all turns to finish.');
  if (work) return {revision,turns};
  summarise(turns);
  if (!goal?.objective || !['complete','completed'].includes(goal.status)) throw Error('A completed standalone Codex goal is required.');
  return {kind:'goal',revision,turns,objectiveHash:createHash('sha256').update(goal.objective.trim().replace(/\r\n/g,'\n')).digest('hex')};
}

function reconcile(plan,work) {
  const rows = plan.turns.filter(r=>r.kind==='codex');
  const primary = work.turns.filter(t=>t.kind==='codex');
  if (rows.length !== primary.length || plan.revision && work.revision !== plan.revision)
    throw Error('Choose the dedicated Work rollout for this plan.');
  rows.forEach((row,i)=>{
    const turn = primary[i];
    if (turn.start < row.start-1000 || Math.abs(turn.end-row.end)>2000 || row.model !== turn.model ||
        (row.effort !== undefined && turn.effort !== undefined && row.effort !== turn.effort) ||
        ![turn,turn.counters].some(sample=>sample && fields.every(k=>row[k] === undefined || row[k] === sample[k])))
      throw Error('Work rollout does not match the plan measurements.');
    for (const k of [...fields,'reasoning','source','responses','compacted']) if (turn[k] !== undefined) row[k] = turn[k];
  });
  plan.turns = [...plan.turns.filter(r=>r.kind!=='guardian'),...work.turns.filter(r=>r.kind==='guardian')];
  plan.revision ??= work.revision;
  return plan;
}

function summarise(rows) {
  if (!rows?.length || !rows.every(r=>valid(r) && count(r.start) && count(r.end) && r.start<=r.end))
    throw Error('Incomplete measurements. Supply the matching Work rollout if Work totals are missing.');
  const sum = key=>rows.reduce((n,r)=>n+r[key],0);
  const active = rows.slice().sort((a,b)=>a.start-b.start);
  let activeMs = 0, last = 0;
  for (const row of active) {
    activeMs += Math.max(0,row.end-Math.max(row.start,last));
    last = Math.max(last,row.end);
  }
  return {total:sum('total'),uncachedInput:sum('input')-sum('cached'),cachedInput:sum('cached'),output:sum('output'),
    activeMs,elapsedMs:last-active[0].start,turns:rows.filter(r=>r.kind!=='guardian').length,
    approvalResponses:rows.filter(r=>r.kind==='guardian').reduce((n,r)=>n+r.responses,0),
    models:[...new Set(rows.map(r=>r.model))],efforts:[...new Set(rows.map(r=>r.effort).filter(Boolean))]};
}

function requireMatchedInputs(plan, baseline, kind) {
  if (plan.kind !== 'conatus' || baseline.kind !== kind ||
      !/^[a-f0-9]{64}$/.test(plan.objectiveHash) || plan.objectiveHash !== baseline.objectiveHash)
    throw Error('Run types or acceptance criteria differ.');
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(plan.revision) || plan.revision !== baseline.revision)
    throw Error('Starting revisions differ or are unavailable.');
}

function usageDelta(first, second) {
  return Object.fromEntries(['total','uncachedInput','cachedInput','output','activeMs','elapsedMs']
    .map(key => [key, second[key] - first[key]]));
}

function compare(plan,goal) {
  requireMatchedInputs(plan,goal,'goal');
  const work = summarise(plan.turns.filter(r=>r.kind==='codex'));
  const guide = summarise(plan.turns.filter(r=>r.kind==='chat'));
  const conatus = summarise(plan.turns), standalone = summarise(goal.turns);
  const primary = summarise(goal.turns.filter(t=>t.kind==='codex'));
  if (work.models.length !== 1 || !work.models[0] || primary.models.length !== 1 || work.models[0] !== primary.models[0])
    throw Error('Use the same Work model for both runs.');
  const delta = usageDelta(standalone,conatus);
  const approvalUsage = rows => sumUsage(rows.filter(t=>t.kind==='guardian'));
  return {conatus,standalone,conatusMinusStandalone:delta,work,guide,primary,
    approvals:{conatus:approvalUsage(plan.turns),standalone:approvalUsage(goal.turns)},
    milestones:plan.milestones,corrections:plan.corrections,localChecks:plan.localChecks,localReviews:plan.localReviews,
    scope:'Reported tokens and timing only. Check both outputs against the same acceptance tests before interpreting differences.'};
}

function comparePlans(fixed, adaptive, modelSwitching = false) {
  requireMatchedInputs(adaptive,fixed,'conatus');
  if (fixed.milestones !== adaptive.milestones) throw Error('Use the same completed milestones in both runs.');
  function summarisePlan(plan) {
    const work = plan.turns.filter(r => r.kind === 'codex');
    const guide = plan.turns.filter(r => r.kind === 'chat');
    if (guide.some(r => !r.effort) || work.some(r => !r.effort)) throw Error('Work and Guide effort measurements are required.');
    return {
      total: summarise(plan.turns), work: summarise(work), guide: summarise(guide),
      decisions: work.map(({step,model,effort,recommendation,applied}) =>
        ({step,effort,recommendation,applied,...(modelSwitching && {model})})),
      corrections: plan.corrections, approvals: sumUsage(plan.turns.filter(r=>r.kind==='guardian')),
    };
  }
  const first = summarisePlan(fixed), second = summarisePlan(adaptive);
  const baseModel = first.work.models[0];
  if (first.work.models.length !== 1 || !baseModel || baseModel !== second.work.models[0] ||
      second.work.models.length !== (modelSwitching ? 2 : 1))
    throw Error(modelSwitching ? 'Use the same starting Work model and one alternate in the switching run.' :
      'Use the same Work model for both runs.');
  if (first.guide.models.length !== 1 || !first.guide.models[0] || second.guide.models.length !== 1 ||
      first.guide.models[0] !== second.guide.models[0] || first.guide.efforts.length !== 1 ||
      second.guide.efforts.length !== 1 || first.guide.efforts[0] !== second.guide.efforts[0])
    throw Error('Use the same Guide model and fixed effort for both runs.');
  if (first.work.efforts.length !== 1 || first.decisions[0].effort !== second.decisions[0].effort ||
      first.decisions.some(turn => turn.effort !== first.work.efforts[0] || turn.recommendation) ||
      second.decisions[0].recommendation ||
      !second.decisions.slice(1).some(turn => turn.recommendation))
    throw Error('Use fixed Work effort in the baseline and record adaptive Work recommendations in the second run.');
  return {fixed:first,adaptive:second,adaptiveMinusFixed:usageDelta(first.total,second.total),milestones:fixed.milestones};
}

// Each fresh Work thread has independent counters and can start after a
// milestone commit. Only the first thread supplies the starting revision.
async function workRollouts(files) {
  const turns = [];
  let revision;
  for (const file of files) {
    const part = await rollout(file,true);
    const start = part.turns[0].start;
    const previous = turns.at(-1);
    if (start === undefined || previous && start < previous.end)
      throw Error('Supply each Work rollout once in chronological order.');
    revision ??= part.revision;
    turns.push(...part.turns);
  }
  return {revision,turns};
}

async function main(args) {
  const [action,a,b,c] = args;
  const read = file=>JSON.parse(fs.readFileSync(file,'utf8'));
  if (action === 'audit' && a) return audit(read(a));
  if (action === 'work' && a && b) return reconcile(read(a),await workRollouts(args.slice(2)));
  if (action === 'goal' && a) return rollout(a);
  if (action === 'compare-plans' && a && b && !c) return comparePlans(read(a),read(b));
  if (action === 'compare-model-switching' && a && b && !c) return comparePlans(read(a),read(b),true);
  if (action === 'compare' && a && b) {
    const plan = read(a);
    return compare(c ? reconcile(plan,await workRollouts(args.slice(3))) : plan, read(b));
  }
  throw Error('Use audit <metrics.json>, work <plan.json> <work.jsonl> [...], goal <rollout.jsonl>, compare <plan.json> <goal.json> [work-rollout.jsonl ...], compare-plans <fixed.json> <adaptive.json>, or compare-model-switching <fixed.json> <switching.json>.');
}

if (require.main === module) main(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{
  console.error(error instanceof SyntaxError ? 'Invalid benchmark JSON.' : error.message);
  process.exitCode = 1;
});
module.exports = {audit,rollout,reconcile,summarise,compare,comparePlans};
