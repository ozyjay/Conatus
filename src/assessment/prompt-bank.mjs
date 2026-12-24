import { readFile } from 'node:fs/promises';
import { assessDraft, explain, effortLabels } from '../../media/assessment/assessment.mjs';
import apple from '../providers/apple-assessment.cjs';
import { assessWithOllama } from '../providers/ollama-assessment.cjs';

function parseBank(bank) {
  const levels = new Map(Object.entries(effortLabels).map(([value, label]) => [label.toLowerCase(), value]));
  const cases = [];
  let reservedProbes = 0;
  for (const section of bank.split(/^## /m).slice(1)) {
    const [heading, ...lines] = section.split('\n');
    const model = heading.split(' · ')[0];
    for (const line of lines.filter(line => line.startsWith('| '))) {
      const [label, guide, work] = line.slice(2, -2).split(' | ');
      if (label === 'Proposed level' || label === '---') continue;
      if (label.endsWith(' · Work probe')) {
        reservedProbes++;
        continue;
      }
      const proposed = levels.get(label.toLowerCase());
      if (!proposed || !guide || !work) throw Error('Unexpected prompt row in ' + heading);
      cases.push({mode:'Guide', model, proposed, draft:guide});
      if (work !== 'Unavailable on this Work target.') cases.push({mode:'Work', model, proposed, draft:work});
    }
  }
  return {cases, reservedProbes};
}

// All candidates come from the same dated prompt bank, including in filtered runs.
function catalogue(cases, mode) {
  const models = new Map();
  for (const row of cases.filter(row => row.mode === mode)) {
    if (!models.has(row.model)) models.set(row.model, {id:row.model, name:row.model, efforts:[]});
    models.get(row.model).efforts.push(row.proposed);
  }
  return models;
}

/** @param {{checker?:string, mode?:string, target?:string, level?:string, ollamaModel?:string}} options */
export async function checkPromptBank({checker = 'rules', mode, target, level, ollamaModel} = {}) {
  if (!['rules','apple','ollama'].includes(checker)) throw Error('Choose --checker rules, apple or ollama.');
  if (mode !== undefined && !['guide','work'].includes(mode)) throw Error('Choose --mode guide or work.');
  if (checker === 'ollama' && !ollamaModel?.trim()) throw Error('Provide --ollama-model with an installed local tag.');
  if (checker !== 'ollama' && ollamaModel !== undefined) throw Error('--ollama-model requires --checker ollama.');

  const bank = await readFile(new URL('../../docs/effort-check-model-prompts.md', import.meta.url), 'utf8');
  const {cases, reservedProbes} = parseBank(bank);
  const selected = cases.filter(row => (mode === undefined || mode === row.mode.toLowerCase()) &&
    (target === undefined || target === row.model) && (level === undefined || level === row.proposed));
  if (!selected.length) throw Error('No prompt-bank cases match the selected mode, target and level.');
  if (checker === 'apple' && await apple.availability() !== 'available') throw Error('Apple Foundation Models is unavailable.');
  const models = {Guide:catalogue(cases,'Guide'), Work:catalogue(cases,'Work')};
  const results = [];
  for (const row of selected) {
    const candidates = row.mode === 'Guide' ? models.Guide : models.Work;
    const model = candidates.get(row.model);
    const context = {draft:row.draft, mode:row.mode === 'Guide' ? 'chat' : 'codex', model, history:[], access:{files:false, web:false}};
    if (checker === 'rules') {
      const advice = explain(assessDraft(context), context);
      const outcome = advice?.question ? 'clarification' : advice?.effort ? 'recommendation' : 'no-suggestion';
      results.push({...row, outcome, advice});
    } else {
      const input = {draft:row.draft, mode:context.mode, history:context.history, allowedEfforts:model.efforts,
        ...(row.mode === 'Guide' && {access:context.access}), targetModel:model.id, candidateModels:[...candidates.values()]};
      const signal = AbortSignal.timeout(50000);
      try {
        const result = checker === 'apple' ? await apple.assess(input, signal) : await assessWithOllama(ollamaModel, input, signal);
        results.push({...row, outcome:result.outcome, advice:result.advice});
      } catch (error) {
        results.push({...row, outcome:'assessment-error', advice:null, error:error instanceof Error ? error.message : String(error)});
      }
    }
  }
  const counts = {};
  for (const {outcome} of results) counts[outcome] = (counts[outcome] ?? 0) + 1;
  const exactLevel = results.filter(row => row.advice?.effort === row.proposed && (!row.advice.modelId || row.advice.modelId === row.model)).length;
  return {checker:checker === 'rules' ? 'local rules' : checker, ...(ollamaModel && {ollamaModel}),
    checked:results.length, reservedProbes, counts, exactLevel, results};
}
