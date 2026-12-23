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
