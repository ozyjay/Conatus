const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {test} = require('node:test');
const {goalStateDirectory,openStorage} = require('../src/cli/storage.cjs');
const {main} = require('../src/cli/cona.cjs');

const cli = join(__dirname,'..','src','cli','cona.cjs');
const goal = 'Check the CLI fixture';

function fixture(t) {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(),'cona-cli-test-')));
  t.after(() => rmSync(workspace,{recursive:true,force:true}));
  return {workspace,state:join(workspace,'state')};
}

test('the CLI requires an interactive terminal for Work and rejects old planning commands', t => {
  const {workspace,state} = fixture(t);
  const run = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
  const flags = ['--workspace',workspace,'--state-dir',state,'--ollama','fixture'];
  assert.match(run('run',goal,...flags).stderr,/interactive terminal/);
  assert.match(run('run','legacy.md',...flags).stderr,/Enter a goal/);
  assert.match(run('run',goal,...flags,'--run-until-complete').stderr,/Unknown option/);
  assert.match(run('plans').stderr,/Unknown command/);
  assert.match(run('benchmark','legacy.md').stderr,/Unknown command/);
  assert.ok(!existsSync(state));
});

test('the CLI reviews a goal and asks for approval before each Work task', {
  timeout:10000, skip:process.platform === 'win32' && 'Fixture uses a POSIX executable',
}, async t => {
  const {workspace,state} = fixture(t);
  const work = join(workspace,'work.jsonl');
  const executable = join(workspace,'codex');
  writeFileSync(executable,`#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
if (process.argv.includes('--version')) {
  console.log('codex-cli 0.178.0');
} else {
  let count = 0;
  readline.createInterface({input:process.stdin}).on('line', line => {
    const {id, method, params} = JSON.parse(line);
    if (id === undefined) return;
    const results = {
      initialize: {userAgent:'fixture'},
      'config/read': {config:{model:'fixture',model_provider:'conatus_ollama',
        model_providers:{conatus_ollama:{base_url:'http://127.0.0.1:11434/v1'}}}},
      'thread/start': {thread:{id:'thread'}, model:'fixture', modelProvider:'conatus_ollama'},
      'thread/resume': {thread:{id:'thread'}, model:'fixture', modelProvider:'conatus_ollama'},
    };
    if (method === 'turn/start') {
      fs.appendFileSync(${JSON.stringify(work)}, JSON.stringify(params.input[0].text) + '\\n');
      results[method] = {turn:{id:'turn-' + ++count, status:'completed',
        items:[{id:'reply',type:'agentMessage',text:'Tests passed.'}]}};
    }
    console.log(JSON.stringify({id,result:results[method]}));
  });
}
`,{mode:0o700});

  let reviews = 0;
  t.mock.method(globalThis,'fetch',async (target,request) => {
    if (String(target).endsWith('/api/show')) return Response.json({capabilities:['completion','tools']});
    assert.equal(target,'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(request.body);
    assert.match(body.messages[0].content,/reviewing completed Work/);
    assert.ok(body.messages.some(message => message.content?.includes(goal)));
    const content = JSON.stringify(++reviews === 1
      ? {decision:'propose',review:'The fixture passes.',instructions:'Document the result.'}
      : {decision:'complete',review:'Goal met.',instructions:''});
    return Response.json({message:{content},done:true});
  });

  const prompts = [];
  const terminal = () => ({
    ...require('../src/cli/terminal.cjs').createTerminal(),
    interactive:true,
    async confirm(prompt) {
      prompts.push(prompt);
      const dispatched = existsSync(work) ? readFileSync(work,'utf8').trim().split('\n').length : 0;
      assert.equal(dispatched,prompts.length - 1);
      return true;
    },
  });
  const status = await main(['run',goal,'--workspace',workspace,'--state-dir',state,
    '--ollama','fixture','--codex-path',executable],terminal);
  assert.equal(status,0);
  assert.equal(reviews,2);
  assert.deepEqual(prompts,Array(2).fill('Dispatch this task to Work? [y/N] '));
  const drafts = readFileSync(work,'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(drafts[0].includes(goal));
  assert.ok(drafts[1].includes('Document the result.'));
  const saved = openStorage(goalStateDirectory(state,workspace,goal)).get('guide.workflow');
  assert.equal(saved.stage,'complete');
  assert.equal(saved.count,2);
  assert.ok(!existsSync(join(workspace,'docs')));
});
