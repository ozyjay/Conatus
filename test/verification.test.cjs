const {test} = require('node:test');
const assert = require('node:assert/strict');
const {verificationEvidence,failedVerification,summary} = require('../src/usage/task-result.cjs');
const {afterWork} = require('../src/workflow/workflow-transitions.cjs');

const command = (text,exitCode,status = 'completed') => ({kind:'command',lines:[text],status,exitCode});
const result = (reply, ...activities) => ({status:'completed',reply,activities});

test('observations and reports keep their provenance without retaining arbitrary command or reply text', () => {
  const entry = result('Private reply\nTests: 14 passed, 0 failed, 2 skipped',
    command("/bin/zsh -lc 'npm test'",0),command('echo private',0));
  const evidence = verificationEvidence(entry);
  assert.equal(evidence.outcome,'observed');
  assert.deepEqual(evidence.checks,[{command:'npm test',status:'completed',exitCode:0,outcome:'observed'}]);
  assert.deepEqual(evidence.report,{kind:'counts',outcome:'reported',passed:14,failed:0,skipped:2});
  assert.doesNotMatch(JSON.stringify(evidence),/private/i);
  assert.equal(verificationEvidence(result('Tests passed.')).outcome,'reported');
});

test('recognised failures win over conflicting observations and reports in either order', () => {
  for (const entry of [
    result('Tests passed',command('npm test',1)),
    result('Tests: 10 passed, 1 failed',command('npm test',0)),
    result('Tests passed\nTests failed'),
    result('Tests failed\nTests passed'),
    result('Tests: 10 passed, 0 failed\nTests: 0 passed, 1 failed'),
    result('Tests passed',command('npm test',0,'failed')),
    result('Tests passed',command('npm test',null,'failed')),
  ]) {
    assert.equal(verificationEvidence(entry).outcome,'failed');
    assert.equal(failedVerification(entry),true);
  }
});

test('only a successful standalone rerun clears the same failed check', () => {
  const entry = result('',command('npm test',1),command('npm run typecheck',0),
    command('npm test || true',0),command('npm test',null),command('npm test',0,'inProgress'));
  assert.equal(verificationEvidence(entry).outcome,'failed');
  entry.activities.push(command('/bin/bash -lc "npm test"',0));
  const evidence = verificationEvidence(entry);
  assert.equal(evidence.outcome,'observed');
  assert.equal(evidence.counts.failures,1);
  assert.equal(evidence.checks.length,2);
  assert.equal(failedVerification(entry),false);
  entry.activities.push(command('npm run typecheck',1));
  assert.equal(verificationEvidence(entry).outcome,'failed');
});

test('unconfirmed commands, unrelated failures and legacy summaries cannot manufacture a pass', () => {
  for (const entry of [
    {},{summary:'Observed · npm test · exit 0'},result('Tests: 0 passed, 0 failed'),
    result('Tests: 12 passed, pending'),result('Tests passed yesterday'),
    {status:'interrupted',reply:'Tests passed'},
    result('',command('npm test',null)),result('',command('npm test',0,'inProgress')),
    result('',command('npm test | tail -1',0)),
  ]) assert.equal(verificationEvidence(entry).outcome,'unknown');
  const unrelated = verificationEvidence(result('',command('rg private',1)));
  assert.equal(unrelated.otherFailure,true);
  assert.equal(unrelated.outcome,'unknown');
  assert.equal(verificationEvidence(result('',command('npm test',null))).checks[0].outcome,'unknown');
});

test('automation and local review effort are independent of summary wording and filenames', async () => {
  const {assessReview} = await import('../media/assessment/assessment.mjs');
  const scope = {goal:'Correct the settings label',instructions:'Rename the Retry button to Try again',
    model:{efforts:['low','medium','high']}};
  const decisions = (entry,display) => {
    const verification = verificationEvidence(entry);
    const record = {id:'task',state:'completed',share:true,summary:display};
    const next = afterWork({stage:'working',task:'task'},record,{authorised:true,recovered:false,
      linkId:'link'});
    const input = {...scope,verification,summary:display};
    return [next?.stage,assessReview(input)?.effort];
  };
  const passed = result('Tests passed',{kind:'files',status:'completed',lines:['Outstanding 9 failed.md']});
  const failed = result('Tests passed',command('npm test',1));
  const incomplete = result('Tests passed',command('npm test',null));
  for (const display of [summary(passed),summary(failed),'Codex reported · Tests passed','New display format']) {
    assert.deepEqual(decisions(passed,display),['waiting','low']);
    assert.deepEqual(decisions(failed,display),['waiting','medium']);
    assert.deepEqual(decisions(incomplete,display),['waiting','medium']);
    assert.deepEqual(decisions(result(''),display),['waiting','medium']);
  }
});
