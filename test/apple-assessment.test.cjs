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
    await apple.assess({ ...input, ...extra });
    const [instructions, prompt, end, ...extraLines] = received.at(-1).split('\n');
    assert.equal(end, '');
    assert.deepEqual(extraLines, []);
    const { classification, ...payload } = JSON.parse(prompt);
    assert.deepEqual(payload, { ...input, ...extra });
    assert.match(instructions, /Classify the user draft/);
    assert.match(instructions, /gpt-6-luna: Suited to frequent, bounded work/);
    if (extra.candidateModels) {
      assert.match(instructions, /compare the available reply or task models/);
      assert.match(instructions, /gpt-6\.1-terra: Suited to visual interpretation/);
    } else assert.doesNotMatch(instructions, /gpt-6\.1-terra:/);
  }
});
