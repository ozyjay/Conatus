const {createHash} = require('node:crypto');

// Give both runners the same requirements without leaking the solution or review history.
function objective({goal,plan}) {
  return [goal, 'Acceptance criteria', ...plan.completed.map(item => '- ' + item.title),
    ...(plan.notes ? ['Decisions and dependencies',plan.notes] : [])].join('\n');
}

function planBenchmark(doc, rows) {
  if (doc.plan.pending.length || !doc.plan.completed.length) throw Error('Choose a completed plan.');
  const events = [...doc.activity.matchAll(/^### (Work|Guide · [a-z]+) · (\S+)$/gm)];
  if (events[0]?.[1] !== 'Work' || events.at(-1)?.[1] !== 'Guide · complete')
    throw Error('The plan needs a recorded Work run and final Guide review.');
  // Older records have no milestone number. Require a unique match for every
  // journal event instead of folding unrelated activity into the same interval.
  const matched = events.map(([,label,time]) => {
    const end = Date.parse(time);
    const candidates = rows.filter(r => (label === 'Work' ? r.kind === 'codex' && r.task : r.kind === 'chat' && r.automatic) &&
      Math.abs(r.end-end) <= 1000);
    if (candidates.length !== 1) throw Error('Missing or ambiguous usage at ' + time + '. Check workspace retention.');
    return candidates[0];
  });
  if (new Set(matched).size !== events.length) throw Error('Plan events overlap.');
  const flows = new Set(matched.map(row=>row.workflow));
  const linked = rows.filter(r => flows.has(r.workflow) && (r.kind === 'codex' || r.automatic && r.kind === 'chat'));
  if (linked.length !== matched.length) throw Error('The retained workflow includes runs outside the plan. Use a dedicated workflow.');
  const checks = rows.filter(r => r.kind === 'check' && flows.has(r.workflow));
  const remote = checks.filter(r => r.provider === 'chatgpt');
  const localReviews = matched.filter(r=>r.localReview).length;
  const turns = [...matched.filter(r=>!r.localReview),...remote].map(
    ({kind,start,end,model,effort,total,input,cached,output,reasoning,status,step,recommendation,applied,
      verification,toolCalls,allocationPolicy,allocationReason}) =>
      ({kind,start,end,model,effort,total,input,cached,output,reasoning,status,step,verification,toolCalls,allocationPolicy,allocationReason,
        ...(recommendation && {recommendation,applied:applied === true})}));
  const brief = objective(doc).trim().replace(/\r\n/g,'\n');
  return {brief,report:{kind:'conatus',revision:matched[0].revision,
    objectiveHash:createHash('sha256').update(brief).digest('hex'),
    milestones:doc.plan.completed.length, corrections:events.filter(e=>e[1]==='Guide · correct').length,
    localReviews, localChecks:checks.length-remote.length,turns}};
}

module.exports = {planBenchmark};
