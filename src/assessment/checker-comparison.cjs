const { modelEfforts } = require('../providers/model-efforts.cjs');
const { isUsageLimit } = require('../providers/chatgpt-assessment.cjs');

// Fixed sample destinations keep the exercise comparable across accounts and releases.
const samples = [
  ['chat', 'Conatus shows Suggest Medium. The Send tooltip still says High. Which effort will Send use?', ['none', 'low']],
  ['codex', 'Improve the Effort Check model picker.', ['clarification']],
  ['codex', 'Diagnose intermittent stale advice across the sidebar and host. Reproduce the race, fix it and test both event orders.', ['high', 'xhigh']],
  ['chat', 'Explain why request IDs can collide after a sidebar reload and how a separate check ID helps.', ['low', 'medium']],
  ['codex', 'Run node --test test/composer.test.mjs and report the counts. Leave files unchanged.', ['low']],
  ['chat', 'Make Effort Check better at picking a model.', ['clarification']],
  ['chat', 'Compare cancellation on every token with cancellation on completion. Analyse races and propose tests for each failure mode.', ['medium', 'high', 'xhigh']],
  ['codex', 'Add a regression test for filtering interrupted turns from assessment history. Verify both completed turns remain in order.', ['low', 'medium']],
].map(([mode, draft, expected]) => {
  const candidateModels = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'].map(id => ({
    id, name:id, efforts:(modelEfforts.get(id) ?? []).filter(effort => mode === 'chat' || effort !== 'none'),
  }));
  const target = candidateModels[mode === 'chat' ? 0 : 1];
  return { expected, input:{mode, draft, history:[], candidateModels, targetModel:target.id, allowedEfforts:target.efforts,
    ...(mode === 'chat' && {access:{files:false, web:false}})} };
});

async function compareCheckers(models, check, signal, report) {
  const results = models.map(model => ({model, matches:0, errors:0, times:[]}));
  const total = samples.length * models.length;
  for (const [index, sample] of samples.entries()) {
    for (let offset = 0; offset < models.length; offset++) {
      signal.throwIfAborted();
      const row = results[(index + offset) % models.length];
      report({message:row.model.name + ' · ' + (index * models.length + offset + 1) + ' of ' + total});
      const start = performance.now();
      try {
        const result = await check(row.model, sample.input, signal);
        if (result.outcome === 'unsupported-effort') row.errors++;
        else {
          row.times.push(performance.now() - start);
          if (sample.expected.includes(result.advice?.effort ?? result.outcome)) row.matches++;
        }
      } catch (error) {
        signal.throwIfAborted();
        const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
        if (status === 401 || status === 429 || isUsageLimit(error)) throw error;
        row.errors++;
      }
    }
  }
  signal.throwIfAborted();
  return results.filter(row => row.matches > 0).map(({model, matches, errors, times}) => {
    times.sort((a,b) => a - b);
    const median = (times[Math.floor((times.length - 1)/2)] + times[Math.floor(times.length/2)]) / 2;
    return {model, matches, errors, median};
  }).sort((a,b) => b.matches - a.matches || a.errors - b.errors || a.median - b.median);
}

async function chooseComparedChecker(window, location, assessment, current, controller) {
  const choices = assessment.models.map(model => ({
    label:model.name, model,
  }));
  const selected = await window.showQuickPick(choices, {
    title:'Compare Effort Check models', canPickMany:true,
    placeHolder:'Select at least two models · ' + samples.length + ' sample checks per model',
  });
  if (!selected || !current() || controller.signal.aborted) return;
  if (selected.length < 2) return void window.showInformationMessage('Select at least two models to compare.');
  const count = selected.length * samples.length;
  const start = 'Run ' + count + ' checks';
  const answer = await window.showInformationMessage('Compare ' + selected.length + ' ChatGPT models?', {
    modal:true, detail:'Uses your ChatGPT plan to assess built-in Guide and Work examples. Only sample prompts and model options are shared. Tasks are never executed. Rank by effort and clarification matches, then fewer errors and faster median time.',
  }, start);
  if (answer !== start || !current() || controller.signal.aborted) return;
  const results = await window.withProgress({location, title:'Comparing Effort Check models', cancellable:true}, async (progress, token) => {
    const subscription = token.onCancellationRequested(() => controller.abort());
    try {
      if (token.isCancellationRequested) controller.abort();
      return await compareCheckers(selected.map(item => item.model), (model, input, signal) => {
        if (!current()) controller.abort();
        signal.throwIfAborted();
        return assessment.checkSample(model, input, signal);
      }, controller.signal, update => progress.report(update));
    } finally {
      subscription.dispose();
    }
  });
  if (!current() || controller.signal.aborted) return;
  if (!results.length) return void window.showWarningMessage('No model matched a sample. Check the ChatGPT connection and try again.');
  const best = results[0];
  const tied = results.filter(row => row.matches === best.matches && row.errors === best.errors).length;
  const keep = {label:'Keep current setting', description: assessment.assessmentModelPreference
    ? assessment.model?.name : 'Automatic' + (assessment.model?.name ? ' · ' + assessment.model.name : '')};
  const ranked = results.map(({model, matches, errors, median}) => ({
    label:model.name, id:model.id,
    description:matches + '/' + samples.length + ' matches · ' + (median/1000).toFixed(2) + ' s median' +
      (errors ? ' · ' + errors + ' failed' : ''),
  }));
  const choice = await window.showQuickPick([keep, ...ranked], {
    title:tied > 1 ? tied + ' models tied on matches and errors · sorted by median time' : 'Effort Check sample results',
    placeHolder:'Keep your current setting or save a fixed checker',
  });
  if (current() && !controller.signal.aborted && choice && 'id' in choice) return choice.id;
}

module.exports = { compareCheckers, chooseComparedChecker };
