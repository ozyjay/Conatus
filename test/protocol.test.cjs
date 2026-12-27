const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {AppServer} = require('../src/codex/app-server.cjs');
const {CodexClient,validEvent} = require('../src/codex/codex-client.cjs');
const {RuntimeResolver} = require('../src/runtime/runtime.cjs');
const {RequestCoordinator,promptRequest} = require('../src/codex/requests.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(tmpdir(),'conatus-protocol-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,'codex');
  await fs.writeFile(file,`#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 0.137.0'); process.exit(0); }
const send = message => console.log(JSON.stringify(message));
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {method,id,error} = JSON.parse(line);
  if (method === 'initialize') send({id,result:{userAgent:'fixture'}});
  if (method === 'account/read') send({id,result:{account:null,requiresOpenaiAuth:true}});
  if (method === 'bad') console.log('invalid');
  if (method === 'quit') process.exit(1);
  if (method === 'unknown') send({method:'future/request',params:{},id:'test'});
  if (id === 'test') send({method:'received',params:error});
});`,{mode:0o755});
  return {file,dir};
}

test('resolver respects explicit override and skips incompatible discovered runtimes', async t => {
  const {file,dir} = await fixture(t);
  const resolver = new RuntimeResolver(dir);
  assert.deepEqual(resolver.candidates(file,'official'),[['Override',file]]);
  await assert.rejects(resolver.resolve(dir,'relative','',()=>{}),/absolute/);
  await assert.rejects(resolver.resolve(dir,file,'',()=>{throw Error('bad handshake');}),/codexPath/);
  resolver.candidates = () => [['Official extension',file],['Standalone',file]];
  let probes = 0;
  await resolver.resolve(dir,'','',()=>{ if (!probes++) throw Error('incompatible'); });
  assert.equal(resolver.selected?.source,'Standalone');
  assert.match(resolver.failures?.[0] ?? '',/incompatible/);
});

for (const method of ['bad','quit']) test('stdio closes pending requests once on ' + method, async t => {
  const {file,dir} = await fixture(t);
  let closes=0;
  /** @type {{code:number} | undefined} */
  let error;
  const server = new AppServer(file,dir,{
    onRequest:()=>undefined, onNotification:(method,p)=>{error=p;}, onClose:()=>closes++,
  });
  t.after(()=>server.close());
  await server.initialise('test');
  assert.equal((await new CodexClient(server).account()).requiresOpenaiAuth,true);
  const pending = server.request('unknown',{});
  for(let n=0;!error && n<100;n++) await new Promise(r=>setTimeout(r,5));
  assert.ok(error);
  assert.equal(error.code,-32601);
  await Promise.all([assert.rejects(pending),assert.rejects(server.request(method,{}))]);
  assert.equal(server.pending.size,0);
  assert.equal(closes,1);
});

test('typed client also validates responses and notifications at runtime', async () => {
  const client = new CodexClient({async request(){return {turn:{status:'completed'}};}});
  await assert.rejects(client.turn('thread','model','draft','low'),/Invalid/);
  assert.equal(validEvent('item/started',{item:{id:'1',type:'fileChange',changes:[null]}}),false);
  // @ts-expect-error Exercise an unknown method from a newer server.
  assert.equal(validEvent('future/notification',{}),false);
});

test('request coordinator serialises, ignores duplicates and cancels late decisions', async () => {
  const requests = new RequestCoordinator();
  const method = 'item/commandExecution/requestApproval';
  let calls=0;
  /** @type {((response:object)=>void) | undefined} */
  let release;
  const prompt = () => {calls++; return new Promise(resolve=>{release=resolve;});};
  const run = id => requests.handle(id,method,()=>true,prompt);
  const first=run(1), second=run(2);
  assert.deepEqual(await run(1),{decision:'cancel'});
  assert.equal(calls,1);
  requests.clear();
  assert.ok(release);
  release({decision:'accept'});
  assert.deepEqual(await first,{decision:'cancel'});
  assert.deepEqual(await second,{decision:'cancel'});
  assert.equal(calls,1);
});

test('MCP form answers preserve primitive types and require submit', async () => {
  const vscode = {
    CancellationTokenSource:class {dispose(){}},
    window:{
      showQuickPick:async opts=>opts.at(-1),
      showInputBox:async ()=>'3',
    },
  };
  const result = await promptRequest(vscode,'mcpServer/elicitation/request',{
    mode:'form',message:'Confirm',serverName:'fixture',requestedSchema:{
      properties:{count:{type:'integer'},enabled:{type:'boolean'}},required:['count','enabled']},
  },null,new AbortController().signal);
  assert.ok(result);
  assert.equal(result.action,'accept');
  assert.deepEqual({...result.content},{count:3,enabled:true});
});

test('sidebar approvals present structured context once and accept only offered choices', async () => {
  const signal = new AbortController().signal;
  const vscode = {CancellationTokenSource:class {dispose(){}}, window:{
    showQuickPick:assert.fail, showInputBox:assert.fail,
  }};
  const method = 'item/commandExecution/requestApproval';
  const params = {
    reason:'Check the local build.\nThis needs Xcode.', cwd:'/fixture',
    command:'xcodebuild -showdestinations', availableDecisions:['accept','decline'],
  };
  const result = await promptRequest(vscode,method,params,null,signal,async request => {
    assert.deepEqual(request, {kind:'approval', title:'Allow this command?', sections:[
      {label:'Reason',text:params.reason}, {label:'Command',text:params.command,code:true},
      {label:'Working directory',text:params.cwd,code:true},
    ], options:[{label:'Decline',decision:'decline'},{label:'Allow once',decision:'accept'}]});
    return {decision:'accept'};
  });
  assert.deepEqual(result,{decision:'accept'});
  const blocked = await promptRequest(vscode,method,{...params,availableDecisions:['decline'],
    networkApprovalContext:{host:'example.test',protocol:'https'}},null,signal,async request => {
    assert.deepEqual(request['title'],'Allow network access?');
    assert.deepEqual(request['sections'][1],{label:'Destination',text:'example.test · https'});
    return {decision:'accept'};
  });
  assert.deepEqual(blocked,{decision:'cancel'});
});

test('sidebar questions validate fixed options and preserve free-text answers', async () => {
  const vscode = {CancellationTokenSource:class {dispose(){}}, window:{
    showQuickPick:assert.fail, showInputBox:assert.fail,
  }};
  const signal = new AbortController().signal;
  const method = 'item/tool/requestUserInput';
  const questions = [
    {id:'format',header:'Output',question:'Which output should I produce?',options:[{label:'Summary',description:'One page.'}]},
    {id:'reason',header:'Notes',question:'What else should I include?',isOther:true,options:[{label:'None'}]},
  ];
  const reply = answers => promptRequest(vscode,method,{questions},null,signal,async () => ({answers}));
  assert.equal(await reply(['Unsupported','My notes']),undefined);
  const result = await reply(['Summary','My notes']);
  assert.deepEqual({...result?.answers},{format:{answers:['Summary']},reason:{answers:['My notes']}});
});

test('Work allows eligible approvals only for the turn where the user chose Allow all', async () => {
  const {CodexSession} = require('../src/codex/codex-session.cjs');
  const vscode = {CancellationTokenSource:class {dispose(){}}};
  let turn = 0;
  let requestId = 0;
  let nextDecision = 'allowAllForTurn';
  let resolveItem = () => {};
  const prompts = [];
  const session = new CodexSession({
    onChange(){}, canUseWorkspace:()=>true,
    approve(method,params,item,signal,approvals) {
      return promptRequest(vscode,method,params,item,signal,async request => {
        prompts.push(request);
        resolveItem();
        return {decision:nextDecision};
      },approvals);
    },
  });
  session.model = {id:'model',efforts:['low']};
  session.server = {async request(method) {
    if (method === 'thread/start') return {thread:{id:'thread'}};
    if (method === 'thread/name/set') return {};
    assert.equal(method,'turn/start');
    return {turn:{id:String(++turn),status:'inProgress'}};
  }};
  const start = async () => {
    assert.ok(session.send('Test local build','low'));
    await new Promise(setImmediate);
  };
  await start();
  const request = (params = {}, method = 'item/commandExecution/requestApproval') =>
    session.serverRequest(method,{threadId:'thread',turnId:String(turn),itemId:'command',command:'npm test',...params},++requestId);
  assert.deepEqual(await request(),{decision:'accept'});
  assert.ok(prompts[0]['options'].some(option => option.label === 'Allow all for this task'));
  assert.match(session.snapshot().taskStatus,/Allow all on for this task/);
  assert.deepEqual(await request({command:'npm run check',kind:'command'}),{decision:'accept'});
  const file = {id:'file',type:'fileChange',changes:[{kind:{type:'update'},path:'README.md'}]};
  session.notify('item/started',{threadId:'thread',turnId:'1',item:file});
  const fileRequest = params => request({itemId:file.id,command:undefined,...params},'item/fileChange/requestApproval');
  assert.deepEqual(await fileRequest({}),{decision:'accept'});
  assert.equal(prompts.length,1);
  for (const params of [
    {networkApprovalContext:{host:'example.test',protocol:'https'}},
    {additionalPermissions:{network:{enabled:true}}},
    {kind:'writeStdin'},
    {availableDecisions:['decline']},
  ]) assert.deepEqual(await request(params),{decision:'cancel'});
  assert.deepEqual(await fileRequest({grantRoot:'/extra'}),{decision:'cancel'});
  assert.equal(prompts.length,6);
  assert.ok(prompts.slice(1).every(prompt => !prompt['options'].some(option => option.decision === 'allowAllForTurn')));
  session.notify('turn/completed',{threadId:'thread',turn:{id:'1',status:'completed',items:[]}});
  await start();
  const command = {id:'command',type:'commandExecution',command:'npm test'};
  resolveItem = () => session.notify('item/completed',{threadId:'thread',turnId:'2',item:{...command,status:'completed'}});
  assert.deepEqual(await request(),{decision:'cancel'});
  resolveItem = () => {};
  nextDecision = 'decline';
  assert.deepEqual(await request({itemId:'next-command'}),{decision:'decline'});
  assert.equal(prompts.length,8);
  assert.doesNotMatch(session.snapshot().taskStatus,/Allow all/);
});

test('sidebar approvals grant session access and persist only the exact offered policy', async () => {
  const signal = new AbortController().signal;
  const vscode = {CancellationTokenSource:class {dispose(){}}, window:{
    showQuickPick:assert.fail, showInputBox:assert.fail,
  }};
  const method = 'item/commandExecution/requestApproval';
  const prefix = ['xcodebuild','-list'];
  const offered = {acceptWithExecpolicyAmendment:{execpolicy_amendment:prefix}};
  const result = await promptRequest(vscode,method,{command:'xcodebuild -list',
    availableDecisions:['accept','acceptForSession','decline',offered],
  },null,signal,async request => {
    const options = request['options'];
    assert.ok(options.some(option => option.decision==='acceptForSession' && !option.advanced));
    assert.equal(options.find(option => option.decision==='persistCommand').rule,'"xcodebuild" "-list"');
    return {decision:'persistCommand',rule:'arbitrary replacement'};
  });
  assert.deepEqual(result,{decision:offered});
  for (const decision of ['acceptForSession','persistCommand']) {
    const unavailable = await promptRequest(vscode,method,{command:'xcodebuild -list',
      availableDecisions:['accept'],proposedExecpolicyAmendment:prefix},null,signal,
    async () => ({decision}));
    assert.deepEqual(unavailable,{decision:'cancel'});
  }
  const networkRule = {host:'example.test',action:'allow'};
  const network = await promptRequest(vscode,method,{networkApprovalContext:{host:'example.test',protocol:'https'},
    proposedNetworkPolicyAmendments:[{host:'different.test',action:'allow'},networkRule],
  },null,signal,async request => {
    const policy = request['options'].find(option => option.decision==='persistNetwork');
    assert.equal(policy.rule,'example.test');
    return {decision:'persistNetwork'};
  });
  assert.deepEqual(network,{decision:{applyNetworkPolicyAmendment:{network_policy_amendment:networkRule}}});
  const permissions = {network:{enabled:true}};
  const session = await promptRequest(vscode,'item/permissions/requestApproval',{permissions},null,signal,
    async () => ({decision:'acceptForSession'}));
  assert.deepEqual(session,{permissions,scope:'session'});
});

test('sidebar request bridge restores pending requests on reload and ignores stale answers', async () => {
  const {createWorkRequestView} = require('../src/extension-host/work-requests.cjs');
  const messages = [];
  const view = createWorkRequestView(message => messages.push(message), () => {});
  const controller = new AbortController();
  const response = view.present({kind:'approval'},controller.signal);
  const {id} = messages.at(-1).request;
  view.sync();
  assert.equal(messages.at(-1).request.id,id);
  view.respond({id:'older-request',response:{decision:'accept'}});
  controller.abort();
  assert.equal(await response,undefined);
  assert.equal(messages.at(-1).request,null);
  const next = view.present({kind:'question'},new AbortController().signal);
  const nextId = messages.at(-1).request.id;
  view.respond({id,response:{decision:'accept'}});
  assert.equal(messages.at(-1).request.id,nextId);
  view.respond({id:nextId,response:{answers:['First']}});
  assert.deepEqual(await next,{answers:['First']});
});

test('stopping an active turn dismisses its prompt and rejects a late approval', async () => {
  const {CodexSession} = require('../src/codex/codex-session.cjs');
  /** @type {((response:object)=>void) | undefined} */
  let finish;
  /** @type {AbortSignal | undefined} */
  let signal;
  const session = new CodexSession({
    onChange(){}, canUseWorkspace:()=>true,
    approve(method,params,item,s) {
      signal = s;
      return new Promise(resolve=>{finish=resolve;});
    },
  });
  session.threadId='t';
  session.server={request:async method=>{assert.equal(method,'turn/interrupt');return {};}};
  const entry = {id:require('node:crypto').randomUUID(), draft:'test', effort:'low', reply:'', status:'inProgress',
    activities:[], error:'', taskId:undefined, attachment:undefined, ollama:undefined};
  session.active = {turnId:'turn', entry, approvalItems:new Map(), task:undefined, options:{}, model:session.model,
    parts:new Map(), started:Date.now(), allowAllApprovals:false, taskStatus:''};
  const method = 'item/commandExecution/requestApproval';
  const params = {threadId:'t',turnId:'turn',itemId:'item',command:'echo test'};
  const decision = session.serverRequest(method,params,1);
  await new Promise(resolve=>setImmediate(resolve));
  await session.stop();
  assert.ok(signal);
  assert.ok(signal.aborted);
  assert.ok(finish);
  finish({decision:'accept'});
  assert.deepEqual(await decision,{decision:'cancel'});
  assert.deepEqual(await session.serverRequest(method,params,2),{decision:'cancel'});
});

test('denied permissions grant nothing and tool questions honour selected answers', async () => {
  const vscode = {
    CancellationTokenSource:class {dispose(){}},
    window:{showQuickPick:async opts=>opts[0],showInputBox:async opts=>opts.value},
  };
  const signal = new AbortController().signal;
  const coordinator = new RequestCoordinator();
  const method = 'item/permissions/requestApproval';
  const result = await coordinator.handle(1,method,()=>true,()=>
    promptRequest(vscode,method,{permissions:{network:{enabled:true}}},null,signal,async () => ({decision:'decline'})));
  assert.deepEqual(result,{permissions:{},scope:'turn'});
  const answer = await promptRequest(vscode,'item/tool/requestUserInput',{
    questions:[{id:'q',header:'Choose',question:'Which?',options:[{label:'First'}]}],
  },null,signal);
  assert.ok(answer);
  assert.deepEqual(answer.answers.q.answers,['First']);
});

test('automatic discovery checks standalone installations before the official extension', () => {
  const resolver = new RuntimeResolver('/extension');
  if (['darwin','linux','win32'].includes(process.platform) && ['arm64','x64'].includes(process.arch)) {
    const candidates = resolver.candidates('', '/official');
    assert.equal(candidates[0][0], 'Standalone');
    assert.equal(candidates.at(-1)?.[0], 'Official extension');
  }
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    assert.ok(resolver.candidates('', '').every(([source]) => source === 'Standalone'));
  }
});

test('malformed pages, events and history cannot enter the session', async () => {
  const client = value => new CodexClient({request:async () => value});
  await assert.rejects(client({data:[{model:'m',supportedReasoningEfforts:[null]}]}).models(null,false),/Invalid/);
  await assert.rejects(client({data:[{name:'server',tools:null}]}).tools(null),/Invalid/);
  await assert.rejects(client({thread:{id:'t',turns:[{status:'completed',id:'u'}]}}).read('t'),/Invalid/);
  const ids = {threadId:'t',turnId:'u'};
  assert.equal(validEvent('item/completed',{...ids,item:{id:'x',type:'fileChange',changes:[null]}}),false);
  assert.equal(validEvent('item/agentMessage/delta',{itemId:'x',delta:'a'}),false);
  assert.equal(validEvent('thread/tokenUsage/updated',{...ids,tokenUsage:{total:{inputTokens:-1}}}),false);
  assert.equal(validEvent('serverRequest/resolved',{threadId:'t',requestId:0}),true);
});
