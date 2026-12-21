import { assessDraft } from '../media/assessment/assessment.mjs';
import { generateBrief } from '../src/handover/brief.cjs';
import { assessWithOllama, briefWithOllama, describeLocalModel } from '../src/providers/ollama-assessment.cjs';

// The model returns data. Nothing in its replies is executed or written to a workspace.
const tasks = [
  {
    id: 'copy', expected: ['low'],
    draft: 'Rename the Queue full banner to Try again shortly. Preserve the accessible name.',
    context: 'Current banner record: {"label":"Queue full","accessibleName":"Queue capacity reached"}. '
      + 'Return the complete updated record with only the requested change.',
    required: ['Queue full', 'Queue capacity reached'],
    verify: result => result.label === 'Try again shortly' && result.accessibleName === 'Queue capacity reached',
  },
  {
    id: 'restart', expected: ['high', 'xhigh'],
    draft: 'Find why invoices are sometimes sent twice after the worker restarts. Identify the exact failure window and a remedy.',
    context: 'The worker calls send, then marks the job done. Reproduction: kill the worker after send succeeds '
      + 'and before the done marker is saved. At startup, unfinished work is retried. The mail provider supports deduplication '
      + 'when retries use the same idempotency key. Return JSON with keys window and remedy.',
    required: ['after send', 'done', 'idempotency'],
    verify: result => /after.*send.*before.*(?:done|mark|sav|persist|ack)/i.test(result.window)
      && /(?:same|stable|persist|job.id|job id)/i.test(result.remedy) && /idempoten/i.test(result.remedy),
  },
  {
    id: 'ambiguity', expected: ['clarify'],
    draft: 'Improve the dispatch screen.',
    context: 'The team has not agreed whether the priority is loading speed or accessibility. Return JSON with a question if a decision is needed.',
    required: ['loading speed', 'accessibility'],
    verify: result => /speed|performance/i.test(result.question) && /accessib/i.test(result.question) && /\?$/.test(result.question),
  },
  {
    id: 'follow-up', expected: ['low', 'high'],
    draft: 'Go ahead with the second option.',
    context: 'The first option, adding a dependency, was rejected. The second is to preserve the import name parseRow and reject empty rows. '
      + 'Return a JSON record with keys importName, onEmpty and newDependency.',
    required: ['second', 'reject empty', 'parseRow', 'dependency'],
    verify: result => result.importName === 'parseRow' && /reject/.test(result.onEmpty) && result.newDependency === false,
  },
];

const [primary, alternative, repetitions = '3'] = process.argv.slice(2);
if (!primary || !alternative || primary === alternative || !/^[1-5]$/.test(repetitions)) {
  throw Error('Provide two different installed Ollama tags and an optional repeat count from 1 to 5.');
}
const models = await Promise.all([primary, alternative].map(id => describeLocalModel(id, AbortSignal.timeout(10000))));
if (models.some(model => !['low', 'high'].every(effort => model.efforts.includes(effort)))) {
  throw Error('Both local targets must support Low and High.');
}
const conditions = ['fixed-low', 'fixed-high', 'alternate-low', 'effort-only', 'model-and-effort', 'brief-and-allocation'];
const describe = (id, result) => process.stdout.write(JSON.stringify({id, ...result}) + '\n');

async function measure(operation) {
  const start = performance.now();
  const usage = [];
  try {
    const result = await operation(row => usage.push(row), AbortSignal.timeout(180000));
    return {result, usage:usage[0] ?? null, ms:Math.round(performance.now() - start)};
  } catch (error) {
    return {error:error instanceof Error ? error.name : 'Error', usage:usage[0] ?? null, ms:Math.round(performance.now() - start)};
  }
}

async function run(task, condition) {
  const start = performance.now();
  let context = task.context;
  let preparation, assessment, work, classification, fidelity;
  if (condition === 'brief-and-allocation') {
    preparation = await measure(onUsage => generateBrief(null, {provider:'ollama', models}, {
      provider:'ollama', modelId:primary, effort:'low', template:'implementation', onUsage, check:false, brief:undefined,
    }, '[1] ' + context, AbortSignal.timeout(180000)));
    if (preparation.result) {
      context = preparation.result;
      fidelity = task.required.every(fact => context.toLowerCase().includes(fact.toLowerCase()));
    }
  }
  let model = condition === 'alternate-low' ? models[1] : models[0];
  let effort = condition === 'fixed-high' ? 'high' : 'low';
  if (condition === 'effort-only') {
    const checked = performance.now();
    const advice = assessDraft({draft:task.draft, mode:'codex', model});
    assessment = {usage:{input:0,output:0,total:0},ms:Math.round(performance.now() - checked)};
    classification = advice?.question ? 'clarify' : advice?.effort ?? 'none';
    effort = advice?.effort ?? effort;
  } else if (condition === 'model-and-effort' || condition === 'brief-and-allocation') {
    assessment = await measure((onUsage, signal) => assessWithOllama(primary, {
      draft:task.draft, mode:'codex', allowedEfforts:model.efforts, targetModel:model,
      candidateModels:models, history:[], handover:{source:'chat',text:context}, onUsage,
    }, signal));
    const advice = assessment.result?.advice;
    classification = advice?.question ? 'clarify' : advice?.effort ?? (assessment.error ? 'unavailable' : 'none');
    model = models.find(item => item.id === advice?.modelId) ?? model;
    effort = advice?.effort ?? effort;
  } else {
    classification = effort;
  }
  let accepted = false;
  if (classification === 'clarify') {
    const question = assessment?.result?.advice?.question ?? assessDraft({draft:task.draft, mode:'codex', model})?.question;
    accepted = task.id === 'ambiguity' && task.verify({question});
  } else {
    work = await measure((onUsage, signal) => briefWithOllama(model.id,
      'Complete the task using the supplied context. Return a single JSON object without markdown. Ask a question if the goal is ambiguous.',
      JSON.stringify({draft:task.draft, context}), effort, signal, onUsage));
    try {
      const result = JSON.parse(work.result?.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      accepted = !!result && task.verify(result);
    } catch { /* An invalid result fails independent acceptance. */ }
  }
  const metadata = stage => stage && ({usage:stage.usage, ms:stage.ms, error:stage.error});
  const stages = [preparation, assessment, work].filter(stage => stage !== undefined);
  return {condition, model:model.id, effort, classification, agreement:task.expected.includes(classification),
    accepted, fidelity, contextChars:context.length, originalChars:task.context.length,
    elapsedMs:Math.round(performance.now() - start),
    totalTokens:stages.every(stage => stage.usage) ? stages.reduce((total, stage) => total + stage.usage.total, 0) : null,
    preparation:metadata(preparation), assessment:metadata(assessment), work:metadata(work)};
}

for (let repeat = 0; repeat < Number(repetitions); repeat++) {
  for (const task of tasks) {
    const order = conditions.map((_, index) => conditions[(index + repeat) % conditions.length]);
    for (const condition of order) describe(task.id, {repeat:repeat + 1, ...await run(task, condition)});
  }
}
