const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {join} = require('node:path');
const {test} = require('node:test');

const cli = join(__dirname,'..','src','cli','cona.cjs');
const run = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});

test('the CLI advertises registration migration and rejects the retired goal workflow', () => {
  const help = run('--help');
  assert.equal(help.status,0);
  assert.match(help.stdout,/use-chatgpt-registration/);
  assert.doesNotMatch(help.stdout,/-- run/);
  const retired = run('run','Implement the milestones');
  assert.equal(retired.status,1);
  assert.match(retired.stderr,/Unknown command/);
  assert.equal(run('use-chatgpt-registration','--help').status,0);
});

test('check-prompts filters the assessment-only report to one Work draft', () => {
  const result = run('check-prompts','--mode','work','--target','gpt-6.2-sol','--level','low');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.checked, 1);
  assert.equal(report.checker, 'local rules');
  assert.equal(report.results[0].mode, 'Work');
  assert.match(report.results[0].draft, /Swift/);
  assert.equal(run('check-prompts','--target','unknown').status, 1);
});
