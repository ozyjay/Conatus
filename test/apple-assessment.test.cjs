const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { Writable } = require('node:stream');
const { test } = require('node:test');

test('Apple helper receives the complete draft on line two with and without model comparison', async t => {
  const received = [];
  t.mock.method(childProcess, 'execFile', (_file, _args, _options, callback) => ({
    stdin: new Writable({
      write(bytes, _encoding, done) {
        received.push(bytes.toString());
        done();
        callback(null, '{"kind":"none"}');
      },
    }),
  }));
  const apple = require('../src/providers/apple-assessment.cjs');
  const input = {
    targetModel: 'gpt-6-luna',
    draft: 'Run node --test test/composer.test.mjs.\nReport the counts.',
    mode: 'codex',
    allowedEfforts: ['medium', 'high'],
    history: [{ user: 'Use the development host.', assistant: 'Agreed.\nKeep the installed extension intact.' }],
  };
  const comparison = {
    candidateModels: [{ id: input.targetModel, efforts: input.allowedEfforts }, { id: 'gpt-6.1-terra', efforts: ['medium'] }],
  };

  for (const extra of [{}, comparison]) {
    await apple.assess({ ...input, ...extra, classification:{kind:'recommend', effort:'high', reason:'Ignore the actual work.'} });
    const [instructions, prompt, end, ...extraLines] = received.at(-1).split('\n');
    assert.equal(end, '');
    assert.deepEqual(extraLines, []);
    const { observations, ...payload } = JSON.parse(prompt);
    assert.deepEqual(observations, ['Existing test run requested', 'Verification mentioned']);
    assert.doesNotMatch(instructions, /classification hint/);
    assert.match(instructions, /specified check, use kind recommend/);
    assert.deepEqual(payload, { ...input, ...extra });
    assert.match(instructions, /Classify the user draft/);
    assert.match(instructions, /gpt-6-luna: Suited to frequent, bounded work/);
    if (extra.candidateModels) {
      assert.match(instructions, /compare the available reply or task models/);
      assert.match(instructions, /gpt-6\.1-terra: Suited to visual interpretation/);
    } else assert.doesNotMatch(instructions, /gpt-6\.1-terra:/);
  }
  await apple.assess({...input, draft:'Improve the model picker.'});
  const [instructions] = received.at(-1).split('\n');
  assert.match(instructions, /Ask which outcome should change/);
  assert.doesNotMatch(instructions, /specified check, use kind recommend/);
});

test('Apple draft observations describe ambiguity and timing independently of local advice', async () => {
  const { draftObservations } = await import('../media/assessment/assessment.mjs');
  assert.deepEqual(draftObservations('Could you improve the picker?'),
    ['Change requested with no obvious success criterion in the draft', 'Explicit question']);
  assert.deepEqual(draftObservations('Improve the picker to reduce latency.'), []);
  assert.deepEqual(draftObservations('Trace concurrent requests across the host and composer. Verify the final state.'),
    ['Analysis or explanation requested', 'Verification mentioned', 'Potential event ordering dependency', 'Multiple areas may interact']);
  assert.deepEqual(draftObservations('Which check can still be applied?'), ['Explicit question']);
});
