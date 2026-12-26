const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {Research, researchReply} = require('../src/workspace/research.cjs');
const {ChatSession} = require('../src/conversations/chat-session.cjs');

const signal = new AbortController().signal;
const read = file => ({type:'function_call',namespace:'workspace',name:'read',call_id:'id', arguments:JSON.stringify({path:file,line:1})});
function readCall(file) {
  const {namespace, ...call} = read(file);
  return {...call, name:'workspace_read'};
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(tmpdir(),'conatus-read-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'main.js'),'source text');
  return root;
}

test('research blocks escapes, private files, non-text files, writes and revoked permissions', async t => {
  const root = await fixture(t);
  await fs.symlink(tmpdir(),path.join(root,'escape'));
  for (const file of ['.env','credentials.json','private.pem','id_rsa']) await fs.writeFile(path.join(root,file),'sensitive');
  await fs.writeFile(path.join(root,'binary'),'hello\0');
  let allowed = true;
  const r = new Research({files:true},root,()=>allowed,()=>{});
  for (const file of ['../main.js','escape','.env','credentials.json','private.pem','id_rsa','binary','/etc/hosts']) {
    assert.match(await r.execute(read(file),signal),/excluded/);
  }
  assert.match(await r.execute({...read('main.js'),name:'write'},signal),/excluded/);
  assert.equal(await r.execute(read('main.js'),signal),'source text');
  allowed = false;
  await assert.rejects(r.execute(read('main.js'),signal),/changed/);
});

test('read results are bounded and stateless continuation retains reasoning only within a request', async t => {
  const root = await fixture(t);
  const refs = [];
  const r = new Research({files:true},root,()=>true,ref=>refs.push(ref));
  const history = [{role:'user',content:'Explain'}];
  let rounds = 0;
  const reply = await researchReply(async params => {
    assert.equal(params.tools[0].type,'function');
    if (!rounds++) return {text:'',output:[{type:'reasoning', encrypted_content:'opaque'},readCall('main.js')]};
    assert.deepEqual(params.input[2], readCall('main.js'));
    assert.equal(params.input[1].encrypted_content,'opaque');
    assert.equal(params.input.at(-1).output,'source text');
    return {text:'OK',output:[]};
  },{input:history},r,signal,()=>{},()=>{});
  assert.equal(reply,'OK');
  assert.equal(history.length,1);
  assert.deepEqual(refs,[{file:'main.js',line:1,end:1}]);
  await fs.writeFile(path.join(root,'main.js'),'a'.repeat(50000));
  for (let i=0;i<10;i++) assert.ok(Buffer.byteLength(await r.execute(read('main.js'),signal))<=16384);
  assert.ok(r.remaining>=0 && r.remaining<128);
});

test('Read does not persist raw results, web is independent and reopening resets access', async t => {
  const root = await fixture(t);
  /** @type {{entries:{references:{file:string}[]}[]} | undefined} */
  let saved;
  const chat = new ChatSession({chatModel:{efforts:[]}, async reply(model,history,effort,signal,delta,r) {
    await r.execute(read('main.js'),signal);
    return 'A concise reply.';
  }},()=>{},record=>{saved=structuredClone(record);});
  chat.workspace=()=>root;
  chat.setAccess({root,web:false,files:true});
  chat.send('Explain','');
  while (chat.active) await new Promise(resolve=>setImmediate(resolve));
  assert.doesNotMatch(JSON.stringify(saved),/source text/);
  assert.ok(saved);
  assert.equal(saved.entries[0].references[0].file,'main.js');
  chat.restoreConversation(saved);
  assert.deepEqual(chat.access,{web:true,files:false});
  chat.setAccess({web:true});
  assert.deepEqual(new Research(chat.access, undefined, () => false, assert.fail).tools.map(t => t.name), ['conatus_clock','web']);
});

test('web citations are visible and tools stop after eight rounds', async () => {
  const refs = [];
  const r = new Research({web:true},undefined,()=>true,ref=>refs.push(ref));
  let rounds = 0;
  const cite = {type:'url_citation',url:'https://example.org/',title:'Example'};
  await researchReply(async params => {
    rounds++;
    if (rounds <= 8) return {text:'', output:[readCall('unavailable')]};
    assert.deepEqual(params.tools,[]);
    return {text:'Web result',output:[{type:'message',content:[{annotations:[cite]}]}]};
  },{input:[]},r,signal,()=>{},()=>{});
  assert.deepEqual(refs,[{url:cite.url,title:cite.title}]);
  assert.equal(rounds,9);
});

test('Chat diagnostics distinguish disabled, unused and invoked tools without recording content', async t => {
  const root = await fixture(t);
  const events = [];
  let invoke = false;
  const chat = new ChatSession({chatModel:{efforts:[]}, async reply(model,history,effort,signal,delta,r) {
    if (invoke) {
      await r.execute(read('main.js'),signal);
      await r.execute(read('private.pem'),signal);
      await r.execute({...read('main.js'),name:'untrusted-name'},signal);
    }
    return 'private answer';
  }}, () => {}, undefined, undefined, (event, details) => events.push({event, ...details}));
  chat.workspace = () => root;
  async function send() {
    assert.ok(chat.send('private draft',''));
    while (chat.active) await new Promise(resolve => setImmediate(resolve));
  }
  chat.setAccess({web:false});
  await send();
  chat.setAccess({root,web:false,files:true});
  await send();
  invoke = true;
  await send();
  chat.restoreConversation({entries:[]});
  const starts = events.filter(e => e.event === 'Chat reply started');
  assert.deepEqual(starts.map(e => e.tools), [
    ['local_time'], ['local_time','workspace'], ['local_time','workspace'],
  ]);
  const tools = events.filter(e => e.event === 'Chat research tool');
  assert.ok(tools.every(e => e.attempt === starts[2].attempt));
  assert.deepEqual(tools.map(e => [e.tool,e.outcome]), [
    ['read','completed'], ['read','unavailable'], ['unknown','rejected'],
  ]);
  assert.deepEqual(events.filter(e => e.event === 'Chat reply finished').map(e => e.toolCalls),[0,0,3]);
  assert.deepEqual(events.at(-1), {event:'Chat access reset', reason:'conversation restored',
    web:true, files:false});
  assert.doesNotMatch(JSON.stringify(events), /conatus-read-|main\.js|private|source text|untrusted-name/);
});

test('combined research isolates a single web lookup from workspace context and streams only the answer', async t => {
  const root = await fixture(t);
  const refs = [];
  const research = new Research({web:true, files:true}, root, () => true, ref => refs.push(ref));
  const history = [{role:'user', content:'private draft'}];
  const lookup = {type:'function_call',name:'lookup_web',call_id:'web',arguments:'{"query":"public topic"}'};
  const delta = () => {};
  let round = 0;
  const reply = await researchReply(async (params, signal, onDelta, event) => {
    const [tool] = params.tools;
    if (tool.type === 'web_search') {
      assert.equal(params.tools.length, 1);
      assert.deepEqual(params.input, [{role:'user',content:'public topic'}]);
      assert.equal(onDelta, undefined);
      assert.equal(params.reasoning.effort, 'medium');
      assert.equal(round, 2);
      event({type:'response.web_search_call.in_progress'});
      const cite = {type:'url_citation',url:'https://example.org/',title:'Example'};
      return {text:'public result',output:[{type:'message',content:[{annotations:[cite]}]}]};
    }
    assert.deepEqual(params.tools.map(t => t.name), ['local_time','workspace_project','workspace_list','workspace_search','workspace_read', ...(round < 2 ? ['lookup_web'] : [])]);
    assert.equal(onDelta, delta);
    if (round++ === 0) return {text:'',output:[readCall('main.js')]};
    if (round === 2) {
      assert.equal(params.input.at(-1).output, 'source text');
      return {text:'',output:[lookup,{...lookup,call_id:'duplicate'}]};
    }
    assert.equal(params.input.at(-2).output, 'public result');
    assert.match(params.input.at(-1).output, /unavailable/);
    return {text:'Done', output:[]};
  }, {input:history,reasoning:{effort:'medium'}}, research, signal, delta, () => {});
  assert.equal(reply, 'Done');
  assert.equal(history.length, 1);
  assert.deepEqual(refs, [{file:'main.js',line:1,end:1},{action:'web'},{url:'https://example.org/',title:'Example'}]);
});

test('empty responses report only known output types and no content', async () => {
  const research = new Research({web:true, files:true}, 'fixture', () => true, () => {});
  await researchReply(async () => ({text:'',output:[{type:'reasoning',content:'private'}, {type:'secret'}]}),
    {input:[]}, research, signal, () => {}, () => {});
  assert.deepEqual(research.emptyOutput, ['reasoning','other']);
});

test('ChatGPT Guide saves returned search sources and explains missing links', async t => {
  const {ChatGptConnection} = require('../src/providers/chatgpt-assessment.cjs');
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  connection.chatModel = {id:'fixture', efforts:[]};
  const events = [];
  const chat = new ChatSession(connection, () => {}, undefined, undefined,
    (event, details) => events.push({event, ...details}));
  const source = {type:'url', url:'https://example.org/public-source'};
  const search = sources => ({type:'web_search_call', status:'completed', action:{type:'search', sources}});
  const streamed = new Map([
    [1, [
      {type:'response.output_item.done', item:search([source, source, {url:'file:///private'}])},
      {type:'response.output_text.delta', delta:'Sourced findings'},
    ]],
    [4, [{type:'response.web_search_call.completed'}]],
    [7, [{type:'response.web_search_call.in_progress'}]],
    [10, [{type:'response.output_text.annotation.added', annotation:{type:'url_citation', url:source.url, title:'Source'}}]],
  ]);
  const lookup = {type:'function_call',name:'lookup_web',call_id:'lookup',arguments:'{"query":"public topic"}'};
  const answer = text => ({type:'message',content:[{type:'output_text',text}]});
  const requestBodies = [];
  const outputs = [
    [lookup], [], [answer('Guide reply')],
    [lookup], [answer('Unverified findings')], [answer('Guide reply')],
    [lookup], [answer('Unverified findings')], [answer('Guide reply')],
    [lookup], [search([{url:'https://example.org/extra'}]), answer('Cited findings')], [answer('Guide reply')],
    [answer('Guide reply')],
  ];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const events = streamed.get(requestBodies.length) ?? [];
    requestBodies.push(JSON.parse(options.body));
    const response = {type:'response.completed',response:{output:outputs.shift()}};
    return new Response([...events, response].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
      {headers:{'Content-Type':'text/event-stream'}});
  });
  for (let i = 0; i < 5; i++) {
    assert.ok(chat.send('Search the web for a public topic.',''));
    while (chat.active) await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(chat.entries.map(entry => entry.status), Array(5).fill('completed'));
  assert.deepEqual(chat.entries[0].references, [{url:source.url}]);
  assert.match(chat.entries[1].searchNotice, /finished without source links/);
  assert.match(chat.entries[2].searchNotice, /did not complete a web search/);
  assert.equal(chat.entries[3].searchNotice, undefined);
  assert.deepEqual(chat.entries[3].references, [{url:source.url,title:'Source'}]);
  assert.equal(chat.entries[4].searchNotice, undefined);
  for (const index of [1, 4, 7, 10]) {
    assert.deepEqual(requestBodies[index].include, ['web_search_call.action.sources']);
    assert.deepEqual(requestBodies[index].input, [{role:'user',content:'public topic'}]);
  }
  assert.equal(requestBodies[2].input.at(-1).output, 'Sourced findings');
  assert.equal(requestBodies[11].input.at(-1).output, 'Cited findings');
  for (const index of [5, 8]) {
    assert.match(requestBodies[index].input.at(-1).output, /no verifiable source links/);
  }
  const outcomes = events.filter(event => event.event === 'Chat reply finished');
  assert.deepEqual(outcomes.map(event => [event.searchOutcome, event.sourceLinks]),
    [['sources',1], ['no-links',0], ['not-searched',0], ['citations',1], ['not-requested',0]]);
  assert.doesNotMatch(JSON.stringify(events), /public topic|public-source|findings/);
});

test('Chat logs only safe HTTP and stream failure fields through the SDK', async t => {
  const {ChatGptConnection} = require('../src/providers/chatgpt-assessment.cjs');
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  connection.chatModel = {id:'fixture', efforts:['medium']};
  const failures = [];
  const chat = new ChatSession(connection, () => {}, undefined,
    (reason, attempt, details) => failures.push({reason,...details}));
  chat.workspace = () => 'fixture';
  chat.setAccess({root:'fixture', web:true, files:true});
  const unsupported = {code:'subscription_sharing_unsupported_capability', param:'input[0].tools[0]', message:'private draft'};
  const stream = event => new Response(event ? 'data: ' + JSON.stringify(event) + '\n\n' : 'data: [DONE]\n\n',
    {headers:{'content-type':'text/event-stream'}});
  const responses = [
    Response.json({error:unsupported}, {status:400}),
    stream({type:'response.failed',response:{error:{code:'private_code',param:'tools[0].private',message:'secret'}}}),
    stream({type:'response.incomplete',response:{incomplete_details:{reason:'content_filter'}}}),
    stream({type:'error',code:'subscription_sharing_usage_limit_exceeded'}),
    stream(),
    stream({type:'response.completed',response:{output:[]}}),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (let i = 0; i < 6; i++) {
    assert.ok(chat.send('private draft','medium'));
    while (chat.active) await new Promise(resolve => setImmediate(resolve));
  }
  assert.match(chat.entries[0].error, /turning off web search/);
  assert.deepEqual(failures, [
    {reason:'response',status:400,code:unsupported.code,param:unsupported.param},
    {reason:'response',event:'response.failed',code:'other',param:'other'},
    {reason:'response',event:'response.incomplete',incomplete:'content_filter'},
    {reason:'usage',event:'error',code:'subscription_sharing_usage_limit_exceeded'},
    {reason:'response',event:'stream.ended'},
    {reason:'response',event:'response.empty'},
  ]);
});

test('Chat reads the local clock only when called and keeps the reading out of saved history', async t => {
  const {ChatGptConnection} = require('../src/providers/chatgpt-assessment.cjs');
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  connection.chatModel = {id:'fixture', efforts:[]};
  const chat = new ChatSession(connection, () => {});
  const requestBodies = [];
  const call = {type:'function_call',name:'local_time',call_id:'clock',arguments:'{}'};
  const fixedTime = new Date('2026-12-16T14:30:00Z');
  t.mock.timers.enable({apis:['Date'],now:fixedTime});
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    requestBodies.push(JSON.parse(options.body));
    const output = requestBodies.length === 1 ? [
      call, {...call, call_id:'invalid', arguments:'{"timeZone":"UTC"}'}, readCall('main.js'),
    ] : [{type:'message',content:[{type:'output_text',text:'Here is the local time.'}]}];
    return new Response('data: ' + JSON.stringify({type:'response.completed',response:{output}}) + '\n\n',
      {headers:{'Content-Type':'text/event-stream'}});
  });
  assert.ok(chat.send('What time is it on this computer?', ''));
  while (chat.active) await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.entries[0].status, 'completed');
  assert.equal(requestBodies.length, 2);
  assert.deepEqual(requestBodies[0].tools.map(t => t.name), ['local_time','lookup_web']);
  assert.doesNotMatch(JSON.stringify(requestBodies[0]), /2026-12-16/);
  const [clock, invalid, file] = requestBodies[1].input.slice(-3);
  assert.equal(clock.type, 'function_call_output');
  assert.equal(clock.call_id, 'clock');
  assert.deepEqual(JSON.parse(clock.output), {
    localTime:fixedTime.toString(),
    timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    utcTime:fixedTime.toISOString(),
  });
  assert.match(invalid.output, /takes no arguments/);
  assert.match(file.output, /excluded/);
  assert.doesNotMatch(JSON.stringify(chat.snapshot()), /2026-12-16/);
});

test('initial tools rejection retries once without the clock and retains selected access', async t => {
  for (const files of [false, true]) {
    const research = new Research({files, web:files}, await fixture(t), () => true, () => {});
    let requests = 0;
    const result = await researchReply(async params => {
      if (++requests === 1) throw Object.assign(Error(), {status:400, param:'tools'});
      assert.deepEqual(params.tools.map(tool => tool.name), files ? ['workspace_project','workspace_list','workspace_search','workspace_read','lookup_web'] : []);
      assert.doesNotMatch(params.instructions, /local_time/);
      if (files && requests === 2) return {text:'', output:[readCall('main.js')]};
      if (files) assert.equal(params.input.at(-1).output, 'source text');
      return {text:'OK', output:[]};
    }, {input:[]}, research, signal);
    assert.equal(result, 'OK');
    assert.equal(requests, files ? 3 : 2);
  }
});

test('file consent applies only to the chosen trusted folder and survives web changes', () => {
  const chat = new ChatSession({}, () => {});
  /** @type {string | undefined} */
  let root = '/first';
  chat.workspace = () => root;
  assert.deepEqual(chat.access, {web:true, files:false});
  assert.equal(chat.snapshot().askFiles, true);
  assert.equal(chat.setAccess({web:true,files:true,root}), true);
  assert.equal(chat.setAccess({web:false}), true);
  assert.deepEqual(chat.access, {web:false,files:true});
  const saved = {...chat.access,root};
  chat.preferences = () => saved;
  chat.restoreConversation();
  assert.equal(chat.snapshot().askFiles, false);
  assert.deepEqual(chat.access, {web:false,files:true});
  root = '/second';
  chat.resetAccess('workspace changed');
  assert.equal(chat.setAccess(saved), false);
  assert.equal(chat.snapshot().askFiles, true);
  assert.deepEqual(chat.access, {web:false,files:false});
  root = undefined;
  chat.resetAccess('workspace changed');
  assert.equal(chat.snapshot().askFiles, false);
  assert.equal(chat.setAccess({web:false,files:true}), false);
});

test('persistent HTTP tools rejection stops with actionable advice', async t => {
  const {ChatGptConnection} = require('../src/providers/chatgpt-assessment.cjs');
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  connection.chatModel = {id:'fixture', efforts:[]};
  const chat = new ChatSession(connection, () => {});
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({error:{param:'tools'}}, {status:400});
  });
  assert.ok(chat.send('review', ''));
  while (chat.active) await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
  assert.match(chat.entries[0].error, /rejected the research tools/);
});

test('tools rejection after streaming begins never replays the request', async () => {
  const research = new Research({web:true}, undefined, () => true, () => {});
  let requests = 0;
  const error = Object.assign(Error(), {status:400, param:'tools'});
  await assert.rejects(researchReply(async (params, signal, delta, event) => {
    requests++;
    event({type:'response.created'});
    throw error;
  }, {input:[]}, research, signal, undefined, () => {}), error);
  assert.equal(requests, 1);
});

test('project discovery is bounded and reads only opted-in repository skill instructions', async t => {
  const root = await fixture(t);
  const folder = path.join(root,'.agents','skills','review');
  await fs.mkdir(folder,{recursive:true});
  await fs.mkdir(path.join(root,'docs','plans'),{recursive:true});
  await fs.writeFile(path.join(root,'AGENTS.md'),'Project rules');
  await fs.writeFile(path.join(root,'docs','plans','launch.md'),'Checklist');
  await fs.writeFile(path.join(folder,'SKILL.md'),'Review workflow');
  await fs.writeFile(path.join(folder,'other.md'),'Not available');
  await fs.writeFile(path.join(folder,'..','SKILL.md'),'Parent file');
  await fs.symlink(folder,path.join(folder,'..','alias'));
  const skill = '.agents/skills/review/SKILL.md';
  const project = {namespace:'workspace',name:'project',arguments:'{}'};
  const run = access => new Research(access,root,()=>true,()=>{});
  const standard = run({files:true});
  assert.match(await run({files:false,skills:true}).execute(project,signal),/excluded/);
  assert.equal(await standard.execute(project,signal),'AGENTS.md\ndocs/plans/launch.md');
  assert.match(await standard.execute(read(skill),signal),/excluded/);
  const enabled = run({files:true,skills:true});
  assert.equal(await enabled.execute(project,signal),skill+'\nAGENTS.md\ndocs/plans/launch.md');
  assert.equal(await enabled.execute(read(skill),signal),'Review workflow');
  for (const file of ['.agents/skills/alias/SKILL.md','.agents/skills/review/other.md','.agents/skills/./SKILL.md','.agents/skills/../SKILL.md']) {
    assert.match(await enabled.execute(read(file),signal),/excluded/);
  }
  assert.match(await enabled.execute({...read('.agents/skills'),name:'list'},signal),/excluded/);
  assert.match(await enabled.execute({...read('.agents/skills'),name:'search',arguments:'{"path":".agents/skills","query":"Review"}'},signal),/excluded/);
});

test('Guide skill permission requires existing file access and resets on folder or permission changes', () => {
  const chat = new ChatSession({},()=>{});
  const root = '/workspace';
  chat.workspace = () => root;
  assert.equal(chat.setAccess({web:false,root,skills:true}),false);
  assert.ok(chat.setAccess({web:false,root,files:true}));
  assert.equal(chat.setAccess({web:false,root:'/other',skills:true}),false);
  assert.ok(chat.setAccess({web:false,root,skills:true}));
  const saved = {root,...chat.access};
  chat.preferences = () => saved;
  chat.resetAccess('restore');
  assert.equal(chat.access.skills,true);
  chat.setAccess({web:false,root,files:false});
  assert.ok(!chat.access.skills);
  chat.workspace = () => '/other';
  chat.resetAccess('changed');
  assert.ok(!chat.access.skills);
});
