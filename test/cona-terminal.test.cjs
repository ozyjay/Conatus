const assert = require('node:assert/strict');
const {PassThrough} = require('node:stream');
const {setImmediate: nextTick} = require('node:timers/promises');
const {test} = require('node:test');
const {createTerminal} = require('../src/cli/terminal.cjs');

function terminalFixture(t) {
  const input = Object.assign(new PassThrough(), {isTTY:true});
  const output = Object.assign(new PassThrough(), {isTTY:true});
  let transcript = '';
  output.on('data', chunk => { transcript += chunk; });
  const terminal = createTerminal(/** @type {typeof process.stdin} */ (/** @type {unknown} */ (input)),
    /** @type {typeof process.stderr} */ (/** @type {unknown} */ (output)));
  t.after(() => terminal.close());
  return {terminal,input,transcript:()=>transcript};
}

test('terminal reviews the same turn-scoped permissions and honours the available decisions', async t => {
  const {terminal,input,transcript} = terminalFixture(t);
  const signal = new AbortController().signal;
  const request = terminal.approve('item/permissions/requestApproval',
    {permissions:{fileSystem:{read:['/fixture']},network:{enabled:true}}},undefined,signal);
  input.write('y\r');
  await nextTick();
  input.write('2\r');
  assert.deepEqual(await request,{permissions:{fileSystem:{read:['/fixture']},network:{enabled:true}},scope:'turn'});
  assert.match(transcript(),/\/fixture/);

  const unavailable = terminal.approve('item/commandExecution/requestApproval',
    {command:'npm test',availableDecisions:['decline']},undefined,signal);
  input.write('y\r');
  await nextTick();
  input.write('2\r');
  assert.deepEqual(await unavailable,{decision:'cancel'});
});

test('terminal collects private Codex answers without echoing or recalling them', async t => {
  const {terminal,input,transcript} = terminalFixture(t);
  const signal = new AbortController().signal;
  const answer = terminal.approve('item/tool/requestUserInput',{
    questions:[{id:'private',header:'Fixture',question:'Private answer?',isSecret:true}],
  },undefined,signal);
  input.write('fixture-private-answer\r');
  assert.deepEqual(await answer,{answers:Object.assign(Object.create(null),{
    private:{answers:['fixture-private-answer']},
  })});
  const later = terminal.confirm('Continue? [y/N] ',signal);
  input.write('\x1b[A\r');
  assert.equal(await later,false);
  assert.doesNotMatch(transcript(),/fixture-private-answer/);
});
