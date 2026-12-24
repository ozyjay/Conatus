// Synthetic inputs only. Benchmarking never reads the open project or executes the tasks.
const groups = {
  explanation:[
    ['What is a queue?', 'low', 'Explain first-in first-out ordering.'],
    ['Explain why retries need idempotency.', 'medium', 'Connect repeated requests to duplicate effects.'],
    ['Compare optimistic and pessimistic locks.', 'medium', 'Explain conflicting updates and blocking.'],
  ],
  documentation:[
    ['Update README installation steps.', 'medium', 'Check documented commands against the build.'],
    ['Document the retry policy in the README.', 'medium', 'Include retry limits and delays.'],
    ['Add release instructions to the docs.', 'medium', 'Include verification before publishing.'],
  ],
  implementation:[
    ['Rename the Retry button to Try again in the failed-job dialog.', 'low', 'Only the visible label changes.'],
    ['Add a clear button to the search field.', 'medium', 'Clear text and restore results.'],
    ['Remember the selected model between sessions.', 'medium', 'Restore a supported preference.'],
  ],
  testing:[
    ['Run the unit tests.', 'low', 'Report the actual exit status.'],
    ['Add unit tests for empty input.', 'medium', 'Verify expected validation.'],
    ['Write integration tests across multiple services.', 'high', 'Include partial failures.'],
  ],
  investigation:[
    ['Find out why queue jobs sometimes run twice after a worker restarts.', 'high', 'Reproduce the timing issue and verify the cause.'],
    ['Diagnose the flaky cache test.', 'high', 'Isolate order or timing dependence.'],
    ['Trace the parser failure on empty input.', 'medium high', 'Locate the failing path and verify with a test.'],
  ],
  refactoring:[
    ['Refactor the parser to reduce duplication.', 'medium', 'Preserve parsing results.'],
    ['Replace the logger across all modules.', 'high', 'Preserve structured fields across modules.'],
    ['Move the validation function to a shared module.', 'medium', 'Update callers and verify behaviour.'],
  ],
  architecture:[
    ['Design a migration plan with rollback.', 'high', 'Specify rollback conditions.'],
    ['Compare queues and streams and recommend one given latency constraints.', 'high', 'Justify the trade-off.'],
    ['Design a plugin architecture for the editor.', 'high', 'Specify lifecycle and isolation.'],
  ],
  multistep:[
    ['Migrate user settings without data loss.', 'high', 'Verify upgrade and recovery.'],
    ['Implement authentication across multiple services.', 'high', 'Cover failure and expiry.'],
    ['Build a full-stack search feature with regression tests.', 'high', 'Verify client and server behaviour.'],
  ],
  ambiguous:[
    ['Improve the queue worker.', 'clarify', 'Ask which outcome matters.'],
    ['Help me write an email.', 'clarify', 'Ask for audience and purpose.'],
    ['Make this better.', 'clarify', 'Clarify the goal.'],
  ],
  followup:[
    ['Implement the second approach.', 'medium high', 'Use SQLite and preserve existing imports.', 'First option is JSON. Second is SQLite. Preserve existing imports.'],
    ['Go ahead.', 'low', 'Only rename the button.', 'Rename the Retry button to Try again in the failed-job dialog.'],
    ['Do that.', 'high', 'Preserve rollback and existing state.', 'Migrate user settings without data loss and verify rollback.'],
  ],
};
const fixtures = Object.entries(groups).flatMap(([group, rows]) => rows.map(([draft, expected, criterion, context],i) => ({
  id:group+'-'+(i+1), draft, expected:expected.split(' '), criterion,
  mode:group === 'explanation' || (group === 'ambiguous' && i === 1) ? 'chat' : 'codex',
  history:context ? [{user:'Confirm the options and constraints.',assistant:context}] : [],
})));

async function benchmark(provider, assess, model, repeats = 3, signal) {
  const rows = [];
  for (const fixture of fixtures) {
    const {draft, mode, history, expected, id} = fixture;
    for (let run = 1; run <= repeats; run++) {
      signal?.throwIfAborted();
      const start = performance.now();
      let result;
      try {
        const advice = await assess({draft,mode,history,allowedEfforts:model.efforts,targetModel:model.id},signal);
        result = advice?.question ? 'clarify' : advice?.effort ?? 'none';
      } catch {
        signal?.throwIfAborted();
        result = 'unavailable';
      }
      rows.push({id,run,provider,target:model.id,result,agreement:expected.includes(result),
        elapsedMs:Math.round(100*(performance.now()-start))/100});
    }
  }
  return rows;
}

async function compare(model, providers, signal) {
  const rows = [];
  for (const [provider,assess] of Object.entries(providers))
    rows.push(...await benchmark(provider,assess,model,3,signal));
  for (const level of ['default', ...model.efforts]) {
    const effort = level === 'default' ? model.defaultEffort : level;
    rows.push(...await benchmark(level,() => ({effort}),model,1,signal));
  }
  return rows;
}
module.exports = {fixtures,compare};
