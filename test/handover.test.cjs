const assert = require('node:assert/strict');
const { test } = require('node:test');
const { submit } = require('../src/conversations/submission.cjs');
const { Handover } = require('../src/handover/handover.cjs');
const { ConversationStore } = require('../src/conversations/conversation-store.cjs');
const { ChatSession } = require('../src/conversations/chat-session.cjs');
const { CodexSession } = require('../src/codex/codex-session.cjs');
const { ChatGptConnection } = require('../src/providers/chatgpt-assessment.cjs');

const completed = (draft, reply) => ({ draft, reply, status: 'completed' });
const finish = () => new Promise(resolve => setImmediate(resolve));

function fixture(values = new Map()) {
  const storage = {
    get(key) { return structuredClone(values.get(key)); },
    async update(key, value) { values.set(key, structuredClone(value)); },
  };
  const messages = [], calls = [];
  const stores = Object.fromEntries(['chat', 'codex'].map(mode =>
    [mode, new ConversationStore(storage, mode, assert.fail)]));
  const model = { id: 'example', efforts: ['low'] };
  const chat = new ChatSession({
    chatModel: model,
    async reply(model, history) { calls.push(history); return 'Review complete'; },
  }, () => {}, (record, continuationRevision) => service.save('chat', record, continuationRevision));
  const codex = new CodexSession({
    canUseWorkspace: () => true, onChange() {}, onSave: record => service.save('codex', record),
  });
  codex.model = model;
  codex.server = { async request(method, params) {
    if (method === 'thread/start') return { thread: { id: 'thread' } };
    if (method === 'thread/resume') return {thread:{id:params.threadId}};
    calls.push(params);
    return { turn: { id: 'turn', status: 'completed', items: [{ id: 'reply', type: 'agentMessage', text: 'Built the schema' }] } };
  } };
  const sessions = { chat, codex };
  const service = new Handover(storage, stores, sessions, assert.fail);
  service.post = data => messages.push(data);
  if (!stores.chat.current()) stores.chat.save({ entries: [
    completed('Design a tracker', 'Use a ledger'),
    { draft: 'private', reply: 'partial', status: 'interrupted' },
    { ...completed('Choose storage', 'Use SQLite'), activities: [{ command: 'private' }],
      attachment: { text: 'private' } },
  ] });
  for (const mode of ['chat', 'codex']) sessions[mode].restoreConversation(stores[mode].current());
  const select = (mode, action = 'continue', index) => {
    service.review(mode, action, index);
    const { token, items, options } = messages.at(-1);
    return { mode, token, destination: options[0].value, indices: items.map(e => e.index), format: 'original' };
  };
  const send = (mode, draft, effort = 'low', attachmentId = service.pending?.id) => submit({
    type: mode + 'Send', modelId: model.id, requestId: 1, draft, effort, attachmentId,
  }, model, model, sessions, service);
  return { values, service, stores, messages, calls, chat, codex, select, send };
}

test('continuing a partial Chat reply preserves the edited handover for the next send', async () => {
  const f = fixture();
  f.service.attach(f.select('chat'));
  assert.ok(f.send('codex', 'Implement the design'));
  await finish();
  f.stores.chat.save({ entries: [...f.chat.entries, {
    draft: 'Original question', reply: 'Partial answer.', status: 'interrupted',
  }] });
  f.chat.restoreConversation(f.stores.chat.current());
  f.service.attach({ ...f.select('codex'), format: 'brief', brief: 'Original brief' });
  await f.service.handle({
    mode: 'chat', action: 'edit', id: f.service.pending.id, brief: 'Edited brief',
  });
  const attachment = f.service.pending;
  const continueReply = () => f.chat.continueReply({
    continuationId: f.chat.snapshot().continuationId, modelId: 'example', effort: 'low',
  });
  const reply = f.chat.connection.reply;
  f.chat.connection.reply = async () => { throw new Error('Connection interrupted'); };
  const firstSaveMessage = f.messages.length;
  assert.ok(continueReply());
  assert.equal(f.service.attachment('chat', attachment.id), attachment);
  await finish();
  assert.equal(f.chat.entries.at(-1).status, 'failed');
  assert.equal(f.service.attachment('chat', attachment.id), attachment);

  f.chat.connection.reply = reply;
  assert.ok(continueReply());
  await finish();
  assert.equal(f.chat.entries.at(-1).status, 'completed');
  assert.equal(f.service.attachment('chat', attachment.id), attachment);
  assert.ok(f.messages.slice(firstSaveMessage).every(message => !message.stale));
  assert.doesNotMatch(JSON.stringify(f.calls.at(-1)), /Edited brief/);
  assert.ok(f.send('chat', 'Next question'));
  await finish();
  assert.match(f.calls.at(-1).at(-1).content, /Edited brief/);
  assert.equal(f.stores.chat.current().entries.at(-1).attachment.text, 'Edited brief');
  assert.equal(f.service.pending, undefined);
});

test('clearing history waits for idle sessions and removes linked records and pending context', async () => {
  const f = fixture();
  f.service.attach(f.select('chat'));
  assert.ok(f.send('codex', 'Implement'));
  await assert.rejects(f.service.clearHistory(), /Wait/);
  await finish();
  assert.ok(f.service.link('chat'));
  f.service.attach(f.select('codex'));
  await f.service.clearHistory();
  assert.equal(f.service.pending, undefined);
  assert.equal(f.codex.threadId, undefined);
  for (const mode of ['chat', 'codex']) {
    assert.deepEqual(f[mode].entries, []);
    assert.deepEqual(f.stores[mode].list(), []);
    assert.equal(f.values.get('conversations.' + mode), undefined);
  }
  assert.equal(f.values.get('conversationLinks'), undefined);
});

test('Chat → Codex → Chat restores links, separates positions and excludes previous payloads', async () => {
  const f = fixture();
  const selection = f.select('chat');
  assert.deepEqual(selection.indices, [0, 2]);
  assert.ok(!JSON.stringify(f.messages).includes('private'));
  f.service.attach(selection);
  assert.equal(f.service.state('chat'), null);
  const id = f.service.pending.id;
  assert.equal(f.send('codex', 'Go', 'high', id), false);
  assert.equal(f.service.pending.id, id);
  assert.ok(f.send('codex', 'Implement it'));
  assert.equal(f.service.pending, undefined);
  assert.equal(f.service.links.length, 0);
  await finish();
  assert.match(f.calls[0].input[0].text, /Use SQLite/);
  assert.equal(f.codex.entries[0].draft, 'Implement it');
  assert.equal(f.service.links[0].chatPosition, 3);
  assert.equal(f.service.links[0].codexPosition, 0);
  const g = fixture(f.values);
  assert.equal(g.service.state('chat')?.updates, 1);
  const reverse = g.select('chat', 'updates');
  assert.doesNotMatch(JSON.stringify(g.messages.at(-1)), /SQLite/);
  g.service.attach({ ...reverse, format: 'brief', brief: 'Schema built.' });
  assert.ok(g.send('chat', 'Review it'));
  await finish();
  assert.match(g.calls[0].at(-1).content, /Schema built/);
  assert.equal(g.service.links[0].chatPosition, 3);
  assert.equal(g.service.links[0].codexPosition, 1);
  assert.equal(g.service.state('codex')?.updates, 1);
  const h = fixture(g.values);
  h.send('chat', 'What next?');
  await finish();
  assert.equal(h.calls[0].filter(e => e.content.includes('Schema built')).length, 1);
  await h.service.handle({ mode: 'chat', action: 'unlink', linkId: h.service.links[0].id });
  assert.equal(fixture(g.values).service.links.length, 0);
  assert.equal(h.chat.entries[3].attachment.text, 'Schema built.');
});

test('replacement requires approval and failed handovers are recoverable without moving positions', async () => {
  const f = fixture();
  f.service.attach(f.select('chat'));
  f.send('codex', 'First');
  await finish();
  const first = f.service.links[0];
  const selection = { ...f.select('chat'), destination: 'new' };
  assert.throws(() => f.service.attach(selection), /replacement/);
  f.service.attach({ ...selection, replace: true });
  assert.ok(f.codex.server);
  f.codex.server.request = async () => { throw new Error('Offline'); };
  f.send('codex', 'Retry this');
  await finish();
  assert.deepEqual(f.service.links, [first]);
  const g = fixture(f.values);
  assert.equal(g.codex.entries[0].status, 'failed');
  g.service.attach({ ...g.select('codex', 'retry', 0), replace: true });
  assert.equal(g.messages.at(-1).draft, 'Retry this');
  g.send('codex', 'Try again');
  await finish();
  assert.equal(g.service.links.length, 1);
  assert.notEqual(g.service.links[0].id, first.id);
  assert.equal(g.stores.codex.list().length, 2);
});

test('large selections reach brief generation and original attachments intact', async () => {
  const f = fixture();
  const reply = 'x'.repeat(300_000);
  f.stores.chat.save({ entries: [completed('a', 'b'), completed('c', reply)] });
  const selection = f.select('chat');
  const expected = 'User\na\n\nAssistant\nb\n\nUser\nc\n\nAssistant\n' + reply;
  let received;
  await f.service.generate({ ...selection, provider: 'chatgpt', modelId: 'selected', effort: '' }, {
    models: [{ id: 'selected', efforts: [] }],
    async brief(text) { received = text; return 'Summary'; },
  });
  assert.equal(received, expected);
  f.service.attach(selection);
  assert.equal(f.service.pending.text, expected);
});

test('invalid selections, obsolete previews and stale or removed attachment IDs cannot send', async () => {
  const f = fixture();
  const selection = f.select('chat');
  assert.throws(() => f.service.attach({ ...selection, indices: [1] }), /changed/);
  assert.throws(() => f.service.attach({ ...selection, format: 'brief', brief: '   ' }), /Enter a brief/);
  f.service.attach({ ...selection, format: 'brief', brief: 'a'.repeat(9000) });
  assert.equal(f.service.pending.text.length, 9000);
  const id = f.service.pending.id;
  await f.service.handle({ mode: 'codex', action: 'edit', id, brief: 'Updated'.repeat(1000) });
  assert.equal(f.service.attachment('codex', id), undefined);
  assert.equal(f.service.pending.text, 'Updated'.repeat(1000));
  const edited = f.service.pending.id;
  f.service.changed();
  assert.equal(f.messages.at(-1).stale, true);
  assert.equal(f.send('codex', 'Go', 'low', edited), false);
  assert.throws(() => f.service.attach(selection), /changed/);
  assert.equal(f.calls.length, 0);
});

test('generation is explicit, selected only and ignores a late result after cancellation', async () => {
  const f = fixture();
  /** @type {((value:string)=>void) | undefined} */
  let resolve;
  /** @type {AbortSignal | undefined} */
  let signal;
  const connection = { models: [{ id: 'selected', efforts: [] }], brief(text, abortSignal) {
    assert.match(text, /SQLite/);
    assert.doesNotMatch(text, /ledger/);
    signal = abortSignal;
    return new Promise(done => { resolve = done; });
  } };
  const selection = f.select('chat');
  assert.equal(typeof signal, 'undefined');
  const generating = f.service.generate({ ...selection, indices: [2], provider: 'chatgpt', modelId: 'selected', effort: '' }, connection);
  f.service.clear();
  assert.ok(signal);
  assert.equal(signal.aborted, true);
  assert.ok(resolve);
  resolve('Stale');
  await generating;
  assert.equal(f.messages.length, 1);
});

test('ChatGPT brief and assessment use distinct requests with explicit handover attribution', async () => {
  const connection = new ChatGptConnection({}, () => {});
  const requests = [];
  connection.chatModel = { id: 'reply' };
  connection.models = [{ id: 'writer', efforts: ['high'] }];
  connection.model = { id: 'checker' };
  connection.assessmentEnabled = true;
  connection.withClient = (signal, timeout, run) => run({ responses: {
    async *create(params) {
      requests.push(params);
      const text = params.model === 'writer' ? 'A brief' : '{"kind":"none"}';
      yield { type: 'response.completed', response: {
        model: params.model, output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      } };
    },
  } }, signal);
  const signal = new AbortController().signal;
  const f = fixture();
  const request = { ...f.select('chat'), provider: 'chatgpt', modelId: 'writer', effort: 'high' };
  await f.service.generate({ ...request, effort: 'low' }, connection);
  await f.service.generate({ ...request, modelId: 'missing' }, connection);
  assert.equal(requests.length, 0);
  await f.service.generate(request, connection);
  const text = f.messages.at(-1).brief;
  assert.equal(text, 'A brief');
  assert.equal(connection.chatModel.id, 'reply');
  assert.deepEqual(requests[0].reasoning, { effort: 'high' });
  const handover = { source: 'chat', text };
  const result = await connection.assess({ mode: 'codex', draft: 'Build it', handover, allowedEfforts: ['low'] }, signal);
  assert.equal(result.contextSource, 'chat');
  assert.deepEqual(requests.map(r => r.model), ['writer', 'checker']);
  assert.ok(requests.every(r => r.store === false && !r.tools));
  assert.deepEqual(JSON.parse(requests[1].input[0].content).handover, handover);
});

test('ordinary switches stay independent and linked actions can reach the archived counterpart', async () => {
  const f = fixture();
  f.service.attach(f.select('chat'));
  f.send('codex', 'First');
  await finish();
  const link = f.service.links[0];
  f.stores.codex.startNew();
  f.codex.newConversation();
  f.service.changed();
  f.send('codex', 'Independent task');
  await finish();
  assert.equal(f.calls.at(-1).input[0].text, 'Independent task');
  assert.equal(f.service.state('codex'), null);
  f.select('chat');
  assert.equal(f.messages.at(-1).options[0].value, 'current');
  await f.service.handle({ action: 'share', mode: 'chat', linkId: link.id });
  assert.equal(f.messages.at(-1).options[0].value, 'linked');
  assert.equal(f.messages.at(-1).options[0].position, 3);
  f.service.clear();
  await f.service.handle({ action: 'open', mode: 'chat', linkId: link.id });
  assert.equal(f.stores.codex.activeId, link.codex);
  assert.equal(f.codex.entries[0].draft, 'First');
  assert.equal(f.service.pending, undefined);
});

test('source or destination revision changes block stale selection and submission', () => {
  const f = fixture();
  const selection = f.select('chat');
  f.chat.historyRevision++;
  assert.throws(() => f.service.attach(selection), /changed/);
  f.service.attach(f.select('chat'));
  f.codex.conversationRevision++;
  assert.equal(f.send('codex', 'Stale'), false);
  assert.equal(f.codex.entries.length, 0);
});

test('local briefs require an advertised model and recheck locality and thinking controls before generation', async t => {
  const f = fixture();
  const selection = f.select('chat');
  const connection = { models: [], brief: assert.fail };
  const calls = [];
  let remote = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('http://127.0.0.1:11434/api/'));
    if (url.endsWith('/tags')) return Response.json({ models: [{ name: 'small', size: 100 }] });
    if (url.endsWith('/show')) return Response.json({
      capabilities: ['completion'], thinking: { values: [false, 'high'] }, remote_host: remote ? 'cloud' : '',
    });
    calls.push(JSON.parse(options.body));
    return Response.json({ done: true, message: { content: 'Local summary' } });
  });
  const request = { ...selection, provider: 'ollama', requestId: 1, modelId: 'small', effort: false };
  await f.service.listBriefModels(request);
  assert.deepEqual(f.messages.at(-1).models[0].efforts, [false, 'high']);
  await f.service.generate(request, connection);
  assert.equal(f.messages.at(-1).brief, 'Local summary');
  assert.equal(calls[0].think, false);
  assert.match(calls[0].messages[1].content, /SQLite/);
  await f.service.generate({ ...request, effort: 'medium' }, connection);
  await f.service.generate({ ...request, modelId: 'unknown' }, connection);
  remote = true;
  await f.service.generate(request, connection);
  assert.equal(calls.length, 1);
  assert.ok(f.messages.at(-1).error);
});

const { TaskCoordinator } = require('../src/workflow/tasks.cjs');

const {WorkflowApplication,createWorkflow} = require('../src/workflow/application.cjs');

test('bounded Work rechecks an approved model and preserves cancellation during catalogue refresh', async () => {
  const base = {id:'base',efforts:['medium','low']};
  const high = {id:'alternate',efforts:['high']};
  const previous = {id:'task',state:'completed',effort:'medium',model:base.id};
  const state = {id:'workflow',stage:'continuing',task:'task',review:'review',
    plan:{pending:['Fix the intermittent import failure']}};
  const dispatches = [];
  /** @type {(available:boolean)=>void} */
  let resolveRefresh = () => assert.fail('Expected a catalogue refresh.');
  const app = Object.assign(Object.create(WorkflowApplication.prototype),{
    highWorkModel:high.id,
    workflow:{state,authorised:true,runUntilComplete:true,
      workBudget:{limits:{maxEffort:'high'},exhausted:()=>undefined},validate:()=>{},pause:assert.fail},
    tasks:{
      history:{find:()=>previous},handover:{revision:()=>1},
      codex:{model:base,draftModel:()=>high,
        entries:[{taskId:'task',activities:[{kind:'command',lines:['npm test'],status:'completed',exitCode:0}]}],
        refreshDraftModel(id,effort,baseId) {
          assert.deepEqual([id,effort,baseId],['alternate','high','base']);
          return new Promise(resolve=>{resolveRefresh=resolve;});
        }},
      continuation:()=>({preview:{model:base},request:{}}),
    },
    dispatch:({request})=>dispatches.push(request),
  });
  const request = {id:'workflow',taskId:'task',reviewId:'review'};
  const cancelled = app.continuePlan(request);
  assert.equal(typeof resolveRefresh,'function');
  app.workflow.authorised = false;
  resolveRefresh(true);
  await cancelled;
  assert.deepEqual(dispatches,[]);
  app.workflow.authorised = true;
  const confirmed = app.continuePlan(request);
  resolveRefresh(true);
  await confirmed;
  assert.deepEqual(dispatches.map(({modelId,effort})=>[modelId,effort]),[['alternate','high']]);
});

test('task dispatch returns detached acceptance and completion outcomes without a workflow', async () => {
  const f = fixture();
  f.chat.entries[2].proposal = true;
  const tasks = new TaskCoordinator(f.service.storage,f.service,assert.fail);
  const outcomes = [];
  tasks.onOutcome = outcome => outcomes.push(outcome);
  tasks.review(2);
  const {token,options} = f.messages.at(-1);
  tasks.prepare({token,destination:options[0].value,indices:[2],format:'original'});
  assert.ok(tasks.preview);
  const proposal = tasks.proposal({id:tasks.preview.id,draft:'Implement storage',effort:'low'});
  tasks.consume(proposal.preview);
  const accepted = tasks.dispatch(proposal,{
    workflow:undefined,planFile:undefined,milestone:undefined,recordPatch:undefined,
  });
  assert.equal(accepted.kind,'accepted');
  assert.equal(accepted.record.state,'dispatching');
  assert.equal(outcomes.length,0);
  await finish();
  assert.equal(outcomes.length,1);
  assert.equal(outcomes[0].kind,'finished');
  assert.equal(outcomes[0].record.state,'completed');
  assert.equal('links' in outcomes[0].record,false);
  assert.equal('completion' in outcomes[0].record,false);
  assert.equal(accepted.record.state,'dispatching');
  outcomes[0].record.state = 'edited';
  assert.equal(tasks.history.find(accepted.record.id).state,'completed');
  assert.equal(f.calls.length,1);
});

/** @param {Function} [check] */
function proposal(check) {
  const f = fixture();
  f.chat.entries[2].proposal = true;
  const tasks = new TaskCoordinator({
    get: (key, fallback) => f.values.get(key) ?? fallback,
    update: async (key, value) => f.values.set(key, value),
  }, f.service, () => {});
  if (check) f.chat.connection.chatModel = {...f.chat.connection.chatModel,efforts:['low','high']};
  const application = new WorkflowApplication(tasks,{
    storage:tasks.storage,publish:() => {},warn:assert.fail,
    checker:() => check ? {model:'reviewer',provider:'local',assess:check} : null,
  });
  application.review(2);
  const {token, options} = f.messages.at(-1);
  tasks.prepare({token, destination:options[0].value, indices:[2], format:'original'});
  assert.ok(tasks.preview);
  return {...f, tasks, application, request:{id:tasks.preview.id, draft:'Use SQLite', effort:'low'}};
}

test('Chat dispatches a confirmed proposal once, with a durable ID, and keeps Chat available', async () => {
  const {chat, codex, tasks, application, request, values, service} = proposal();
  let turns = 0;
  /** @type {((response:object)=>void) | undefined} */
  let resolve;
  assert.ok(codex.server);
  codex.server.request = async (method, params) => {
    if (method === 'thread/start') return {thread:{id:'t'}};
    turns++;
    assert.equal(values.get('codex.taskJournal')[0].threadId, 't');
    assert.equal(params.clientUserMessageId, request.id);
    return new Promise(done => {resolve=done;});
  };
  await application.run(request);
  await assert.rejects(application.run(request));
  await finish();
  assert.equal(turns,1);
  assert.equal(chat.send('What else?', 'low'),true);
  await finish();
  assert.ok(codex.active);
  assert.ok(resolve);
  resolve({turn:{id:'turn',status:'completed',items:[{type:'agentMessage',id:'r',text:'Tests passed'}]}});
  await finish();
  assert.equal(tasks.visible()[0].state,'completed');
  assert.match(tasks.visible()[0].summary,/Tests passed/);
  assert.ok(service.link('chat'));
  assert.equal(chat.send('What happened?', 'low'),true);
  await finish();
});

test('Chat rejects stale proposals and does not start a turn on journal write failure', async () => {
  const f = proposal();
  f.chat.setAccess({web:false});
  await assert.rejects(f.application.run(f.request));
  assert.equal(f.calls.length,0);
  const second = proposal();
  second.tasks.storage.update = async () => { throw Error('storage failed'); };
  await second.application.run(second.request);
  await finish();
  assert.equal(second.calls.length,0);
  assert.equal(second.tasks.visible()[0].state,'failed');
});

test('a lost response reconciles by client message ID without replaying the turn', async () => {
  const {tasks, application, codex, request} = proposal();
  const methods = [];
  assert.ok(codex.server);
  codex.server.request = async method => {
    methods.push(method);
    if (method === 'thread/start') return {thread:{id:'t'}};
    if (method === 'thread/read') return {thread:{id:'t', turns:[{id:'turn',status:'completed',items:[
      {id:'u',type:'userMessage',clientId:request.id}, {id:'a',type:'agentMessage',text:'Done.'}]}]}};
    throw Error('Lost connection');
  };
  await application.run(request);
  await finish();
  assert.equal(tasks.visible()[0].state,'unknown');
  await tasks.reconcile();
  assert.equal(tasks.visible()[0].state,'completed');
  assert.deepEqual(methods,['thread/start','turn/start','thread/read']);
});

test('task return policy survives reopening and excludes raw Codex messages', async () => {
  for (const share of [true,false]) {
    const f = proposal();
    await f.application.run({...f.request,share});
    await finish();
    const record = f.tasks.visible()[0];
    assert.equal(record.share,share);
    assert.doesNotMatch(record.summary,/Built the schema/);
    const fresh = fixture(f.values);
    const tasks = new TaskCoordinator(f.tasks.storage,fresh.service,assert.fail);
    assert.equal(tasks.visible()[0].id,record.id);
    const revision = fresh.chat.historyRevision;
    await tasks.handle({action:'refresh',id:record.id});
    await tasks.handle({action:'refresh',id:record.id});
    assert.equal(fresh.chat.historyRevision,revision);
    assert.equal(fresh.chat.send('What changed?', 'low'),true);
    await finish();
    const sent = fresh.calls.at(-1);
    assert.equal(sent.filter(m => m.content.includes(record.summary)).length,Number(share));
    assert.doesNotMatch(JSON.stringify(sent),/Built the schema/);
    await tasks.handle({action:'share',id:record.id});
    const preview = fresh.messages.at(-1);
    assert.equal(preview.type,'handoverPreview');
    assert.equal(preview.items.length,1);
    assert.match(preview.items[0].text,/Built the schema/);
    assert.equal(fresh.calls.length,1);
  }
});

test('a late task updates its originating conversation only, including after a history switch', async () => {
  const f = proposal();
  /** @type {((response:object)=>void) | undefined} */
  let done;
  assert.ok(f.codex.server);
  f.codex.server.request = async method => method === 'thread/start' ? {thread:{id:'late'}} :
    new Promise(resolve => {done = resolve;});
  await f.application.run(f.request);
  await finish();
  const store = f.service.stores.chat;
  const original = store.activeId;
  store.startNew();
  f.chat.newConversation();
  assert.ok(done);
  done({turn:{id:'late-turn',status:'completed',items:[
    {id:'cmd',type:'commandExecution',command:'private test command',status:'completed',exitCode:0},
    {id:'answer',type:'agentMessage',text:'private output'},
  ]}});
  await finish();
  assert.deepEqual(f.tasks.visible(),[]);
  f.chat.restoreConversation(store.open(original));
  assert.equal(f.tasks.visible().length,1);
  const result = f.tasks.visible()[0].summary;
  assert.match(result,/1 succeeded/);
  assert.doesNotMatch(result,/private|Tests passed/);
});

test('structured briefs and fidelity use the selected source and never auto-attach', async () => {
  const f = fixture();
  f.service.review('chat','continue');
  const {token,options} = f.messages.at(-1);
  const model = {id:'test',efforts:[]};
  const calls = [];
  const connection = {models:[model],brief:async (text,signal,m,e,prompt) => {
    calls.push({text,prompt}); return 'Decision [3]';
  }};
  const selection = {token,destination:options[0].value,indices:[2],provider:'chatgpt',modelId:'test',effort:''};
  await f.service.generate({...selection,template:'implementation'},connection);
  assert.match(calls[0].text,/\[3\]/);
  assert.doesNotMatch(calls[0].text,/ledger|private/);
  assert.match(calls[0].prompt,/Acceptance criteria/);
  await f.service.generate({...selection,check:true,brief:'Edited'},connection);
  assert.match(calls[1].text,/Edited/);
  assert.match(calls[1].prompt,/invented decisions/);
  assert.equal(f.messages.at(-1).findings,'Decision [3]');
  assert.equal(f.service.pending,undefined);
});

test('restart releases only proposals interrupted before the durable thread checkpoint', async () => {
  const f = proposal();
  f.values.set('codex.taskJournal', [
    {id:'unsent',chat:f.service.stores.chat.activeId,index:2,state:'dispatching'},
    {id:'uncertain',state:'dispatching',threadId:'t'},
  ]);
  const restored = new TaskCoordinator(f.tasks.storage,f.service,assert.fail);
  restored.review(2);
  await restored.tail;
  assert.deepEqual(f.values.get('codex.taskJournal'),[{id:'uncertain',state:'unknown',threadId:'t'}]);
  assert.equal(f.calls.length,0);
});

async function lostTask(turn) {
  const f = proposal();
  assert.ok(f.codex.server);
  f.codex.server.request = async method => {
    if (method === 'thread/start') return {thread:{id:'t'}};
    if (method === 'thread/read') return {thread:{id:'t',turns:[{id:'turn',status:'completed',...turn}]}};
    throw Error('Lost connection');
  };
  await f.application.run(f.request);
  await finish();
  const record = f.tasks.tasks[0];
  record.turnId = 'turn';
  return {...f,record};
}

test('incomplete recovery data leaves history and the task unresolved', async () => {
  for (const turn of [{},{items:[],itemsView:'notLoaded'}]) {
    const {tasks,service,record} = await lostTask(turn);
    const saved = service.stores.codex.records.get(record.codex);
    const before = structuredClone(saved);
    await tasks.reconcile();
    assert.deepEqual(saved,before);
    assert.equal(record.state,'unknown');
  }
});

test('recovery respects a newer link on the Codex side', async () => {
  const {tasks,service,record} = await lostTask({items:[{type:'webSearch',id:'w',query:'SQLite'}]});
  const newer = {chat:'other',codex:record.codex,id:'newer'};
  service.links = [newer];
  await tasks.reconcile();
  assert.deepEqual(service.links,[newer]);
  assert.equal(record.state,'completed');
  assert.equal(service.stores.codex.records.get(record.codex).entries.at(-1).activities[0].kind,'tool');
});

test('a failed history write leaves recovery retryable without publishing the result', async () => {
  const {tasks,service,record} = await lostTask({items:[]});
  const store = service.stores.codex;
  const before = structuredClone(store.records.get(record.codex));
  const update = store.storage.update;
  store.storage.update = async () => { throw Error('Write failed'); };
  await tasks.reconcile();
  assert.equal(record.state,'unknown');
  assert.deepEqual(store.records.get(record.codex),before);
  assert.equal(service.link('codex',record.codex),undefined);
  store.storage.update = update;
  await tasks.reconcile();
  assert.equal(record.state,'completed');
  assert.equal(service.link('codex',record.codex).chat,record.chat);
});

test('recovery honours an explicit unlink after dispatch', async () => {
  const {tasks,service,record} = await lostTask({items:[]});
  record.links = {chat:'original',codex:'original'};
  service.links = [];
  await tasks.reconcile();
  assert.equal(record.state,'completed');
  assert.deepEqual(service.links,[]);
});

test('Finish returns reviewed Codex work to Guided and waits for an explicit send', async () => {
  const f = proposal();
  await f.application.run({...f.request, share:false});
  await finish();
  const id = f.tasks.visible()[0].id;
  const original = f.stores.chat.activeId;
  const record = f.stores.codex.current();
  record.entries.push(
    {...completed('Partial', 'private'), status:'interrupted'},
    completed('Rerun checks', '128 tests passed'),
    {...completed('Another task', 'unrelated'), taskId:'another'},
    completed('Later', 'unrelated'),
  );
  f.stores.codex.save(record);
  await finish();
  const fresh = fixture(f.values);
  const tasks = new TaskCoordinator(f.tasks.storage, fresh.service, assert.fail);
  await tasks.handle({action:'finish',id});
  const preview = fresh.messages.at(-1);
  assert.equal(preview.guided,true);
  assert.match(preview.taskSummary,/Codex task · completed/);
  assert.deepEqual(preview.items.map(item => item.index),[0,2]);
  assert.equal(preview.options[0].id,original);
  assert.equal(fresh.service.pending,undefined);
  const selection = {token:preview.token,destination:'current',format:'original'};
  assert.throws(() => fresh.service.attach({...selection,indices:[0,3]}));
  fresh.service.attach({...selection,indices:[0,2]});
  const attached = fresh.messages.at(-1);
  assert.equal(attached.guided,true);
  assert.equal(attached.mode,'chat');
  assert.match(attached.attachment.text,/Built the schema[\s\S]*128 tests passed/);
  assert.doesNotMatch(attached.attachment.text,/private|unrelated/);
  assert.equal(fresh.calls.length,0);
  assert.ok(fresh.send('chat','What next?'));
  await finish();
  assert.equal(fresh.service.link('chat').codexPosition,3);
  assert.match(fresh.calls[0].at(-1).content,/128 tests passed/);
});

test('restored task summaries distinguish shell writes and reported verification without copying commands', async () => {
  const f = proposal();
  await f.application.run(f.request);
  await finish();
  const saved = f.stores.codex.current();
  const entry = saved.entries[0];
  const command = {kind:'command',status:'completed',exitCode:0};
  entry.activities = [
    {kind:'files',status:'completed',lines:['src/store.cjs']},
    {...command,lines:[`/bin/bash -lc "cat >> test/store.test.cjs <<'EOF'\nprivate\nEOF\nnode --test"`]},
    {...command,lines:['cat > ../private <<EOF\nsecret\nEOF']},
    {...command,exitCode:1,lines:['cat > failed.txt <<EOF\nsecret\nEOF']},
  ];
  entry.reply = 'private\n**Verification:** `npm run check` passed both TypeScript checks and all 128 tests.';
  f.stores.codex.save(saved);
  await finish();
  const fresh = fixture(f.values);
  const tasks = new TaskCoordinator(f.tasks.storage, fresh.service, assert.fail);
  const result = tasks.visible()[0].summary;
  assert.match(result,/2 files/);
  assert.match(result,/Shell write to test\/store.test.cjs/);
  assert.match(result,/Codex reported · TypeScript checks passed, 128 tests passed/);
  assert.doesNotMatch(result,/private|secret|failed.txt|node --test|unconfirmed\.$/);
  const {summary} = require('../src/usage/task-result.cjs');
  assert.match(summary(completed('check','- **Tests:** 128 passed, 1 failed, 0 skipped')),/128 passed, 1 failed/);
});

test('workflow handles recovery and requests continuation by ID without a task coordinator', async () => {
  const f = fixture();
  const requests = [];
  const workflow = createWorkflow({
    storage:f.service.storage,handover:f.service,history:{find:assert.fail,save:assert.fail},
    checker:()=>null,publish:()=>{},warn:assert.fail,
  });
  workflow.onContinuation = request => requests.push(request);
  const record = {chat:f.stores.chat.activeId,codex:f.stores.codex.activeId,id:'task',
    state:'completed',share:true,summary:'Done'};
  const config = {goal:'Tracker',plan:trackerPlan(),adaptive:false,effort:'low',runUntilComplete:true};
  workflow.accepted(record,workflow.prepare(record.chat,record.codex,config,undefined,undefined));
  workflow.finished(record,true);
  workflow.finished(record,true);
  assert.equal(workflow.state.count,1);
  assert.equal(workflow.state.stage,'working');
  assert.deepEqual(requests,[]);
  const review = {id:'review',reviewTask:record.id,decision:'propose'};
  f.chat.entries.push(review);
  Object.assign(workflow.state,{stage:'reviewing',review:review.id});
  await workflow.advance(workflow.state,review,record,new AbortController().signal);
  assert.deepEqual(requests,[{id:workflow.state.id,reviewId:'review',taskId:'task'}]);
  assert.equal(f.calls.length,0);
});

/** @param {Function} [check] */
function automated(check = async () => ({advice:{effort:'high'}})) {
  const f = proposal(check);
  const {workflow} = f.application;
  workflow.sync();
  const config = {version:workflow.version,goal:'Implement the tracker',adaptive:true,effort:'low'};
  const reviews = [];
  f.chat.connection.reply = async (model, history, effort, signal, delta, research) => {
    reviews.push({history,effort,access:research.access});
    return JSON.stringify({decision:'propose',review:'Storage is ready.',instructions:'Add a list view.'});
  };
  return {...f, workflow, reviews, config, run:() => f.application.run({...f.request,automation:config})};
}

// Observe the actual workspace writes. Each snapshot can be opened independently
// of the running coordinator, as if the extension host stopped at that point.
function traceCompletion(f, failAt = '') {
  const snapshots = new Map();
  const writes = [];
  const storage = f.tasks.storage = f.service.storage;
  const update = storage.update;
  storage.update = async (key,value) => {
    let step;
    if (key === 'codex.taskJournal' && value[0]?.completion) step = 'checkpoint';
    if (key === 'conversations.codex' && value.records[0]?.entries[0]?.status === 'completed') step = 'exchange';
    if (key === 'conversationLinks') step = 'link';
    if (key === 'codex.taskJournal' && value[0]?.state === 'completed') step = 'terminal';
    if (step) {
      if (!writes.length) snapshots.set('before',structuredClone(f.values));
      writes.push(step);
      if (step === failAt) {
        failAt = '';
        throw Error('Interrupted ' + step);
      }
    }
    await update(key,value);
    if (step && !snapshots.has(step)) snapshots.set(step,structuredClone(f.values));
  };
  return {snapshots,writes};
}

/** @param {(message:string) => void} [warn] */
function reopenTask(values, warn = assert.fail) {
  const f = fixture(structuredClone(values));
  const methods = [];
  const [record] = values.get('codex.taskJournal');
  assert.ok(f.codex.server);
  f.codex.server.request = async method => {
    methods.push(method);
    return {thread:{id:record.threadId,turns:[{id:'turn',status:'completed',items:[
      {type:'userMessage',id:'user',clientId:record.id},
      {type:'agentMessage',id:'reply',text:'Built the schema'},
    ]}]}};
  };
  const storage = f.service.storage;
  const tasks = new TaskCoordinator(storage,f.service,warn);
  const {workflow} = new WorkflowApplication(tasks,{
    storage,checker:()=>null,publish:()=>{},warn:assert.fail,
  });
  return {...f,tasks,workflow,methods};
}

function assertSavedCompletion(f) {
  const journal = f.values.get('codex.taskJournal');
  assert.equal(journal.length,1);
  const [task] = journal;
  assert.equal(task.state,'completed');
  assert.equal(task.turnId,'turn');
  assert.equal(task.completion,undefined);
  assert.doesNotMatch(JSON.stringify(journal),/Built the schema/);
  const [work] = f.values.get('conversations.codex').records;
  assert.equal(work.entries.length,1);
  assert.equal(work.entries[0].taskId,task.id);
  assert.equal(work.entries[0].status,task.state);
  assert.equal(work.entries[0].reply,'Built the schema');
  assert.equal(f.values.get('conversationLinks').length,1);
  assert.equal(f.service.link('chat').chatPosition,task.index+1);
}

test('restarting at every completion write recovers once without Work replay or Guide review', async () => {
  const f = automated();
  const {snapshots} = traceCompletion(f);
  await f.run();
  await finish();
  assert.equal(f.calls.length,1);
  assert.deepEqual([...snapshots.keys()],['before','checkpoint','exchange','link','terminal']);
  for (const [step,values] of snapshots) {
    const restored = reopenTask(values);
    await finish();
    if (step === 'before') {
      assert.equal(restored.tasks.visible()[0].state,'unknown');
      await Promise.all([restored.tasks.reconcile(),restored.tasks.reconcile()]);
    }
    assertSavedCompletion(restored);
    const saved = structuredClone(restored.values);
    await restored.tasks.reconcile();
    await restored.tasks.handle({action:'refresh',id:f.request.id});
    await finish();
    assert.deepEqual(restored.values,saved,step);
    assert.deepEqual(restored.methods,step === 'before' ? ['thread/read'] : [],step);
    assert.equal(restored.workflow.state.stage,'paused');
    assert.ok(!restored.workflow.authorised);
    assert.equal(restored.calls.length,0);
    assert.equal(restored.chat.entries.some(e => e.reviewTask),false);
  }
});

test('an older terminal journal with unfinished history needs a unique thread result and keeps links unchanged', async () => {
  const f = proposal();
  const {snapshots} = traceCompletion(f);
  await f.application.run(f.request);
  await finish();
  const values = snapshots.get('before');
  const [legacy] = values.get('codex.taskJournal');
  Object.assign(legacy,{state:'completed',turnId:'turn',summary:'Premature result'});
  delete legacy.links;
  const restored = reopenTask(values);
  assert.equal(restored.tasks.visible()[0].state,'unknown');
  assert.equal(restored.tasks.visible()[0].summary,undefined);
  await restored.tasks.reconcile();
  await restored.tasks.reconcile();
  assert.deepEqual(restored.methods,['thread/read']);
  assert.equal(restored.tasks.visible()[0].state,'completed');
  assert.equal(restored.codex.entries[0].reply,'Built the schema');
  assert.deepEqual(restored.service.links,[]);
});

test('a private checkpoint retries offline after another write failure and preserves a newer link', async () => {
  const f = proposal();
  const {snapshots} = traceCompletion(f);
  await f.application.run({...f.request,share:false});
  await finish();
  const values = snapshots.get('checkpoint');
  const [pending] = values.get('codex.taskJournal');
  const newer = {chat:'other',codex:pending.codex,id:'newer'};
  values.set('conversationLinks',[newer]);
  const warnings = [];
  const restored = reopenTask(values,message => warnings.push(message));
  restored.codex.model = null;
  const {writes} = traceCompletion(restored,'exchange');
  await finish();
  assert.equal(warnings.length,1);
  assert.equal(restored.tasks.visible()[0].state,'unknown');
  const refresh = () => restored.tasks.handle({action:'refresh',id:pending.id});
  await Promise.all([refresh(),refresh()]);
  await refresh();
  assert.deepEqual(writes,['exchange','exchange','terminal']);
  assert.deepEqual(restored.methods,[]);
  assert.deepEqual(restored.values.get('conversationLinks'),[newer]);
  const [task] = restored.tasks.visible();
  assert.equal(task.state,'completed');
  assert.equal(task.share,false);
  assert.ok(restored.chat.send('What changed?', 'low'));
  await finish();
  assert.doesNotMatch(JSON.stringify(restored.calls),/Codex task result|Built the schema/);
});

test('concurrent checkpoint refresh during direct Work preserves both replies across restart', async () => {
  const f = automated();
  const {snapshots} = traceCompletion(f,'exchange');
  await f.run();
  await finish();
  assert.equal(f.calls.length,1);
  assert.equal(f.reviews.length,0);

  const warnings = [];
  const restored = reopenTask(snapshots.get('checkpoint'),message => warnings.push(message));
  traceCompletion(restored,'exchange');
  await finish();
  assert.equal(warnings.length,1);
  assert.equal(restored.tasks.visible()[0].state,'unknown');
  assert.equal(restored.codex.entries[0].status,'interrupted');

  const {codex,methods,tasks} = restored;
  assert.ok(codex.server);
  codex.server.request = async method => {
    methods.push(method);
    if (method === 'thread/resume') return {thread:{id:'thread'}};
    return {turn:{id:'direct',status:'inProgress'}};
  };
  assert.ok(restored.send('codex','List the tables'));
  await finish();
  const event = {threadId:'thread',turnId:'direct',itemId:'answer'};
  codex.notify('item/agentMessage/delta',{...event,delta:'Found '});
  const direct = codex.entries[1];
  const refresh = () => tasks.handle({action:'refresh',id:f.request.id});
  await Promise.all([refresh(),refresh()]);
  assert.equal(tasks.visible()[0].state,'completed');
  assert.equal(codex.entries[1],direct);
  assert.equal(direct.reply,'Found ');
  assert.equal(direct.status,'inProgress');
  codex.notify('item/agentMessage/delta',{...event,delta:'two tables.'});
  codex.notify('turn/completed',{...event,turn:{id:'direct',status:'completed'}});
  await finish();

  const restarted = reopenTask(restored.values);
  await restarted.tasks.reconcile();
  await finish();
  for (const session of [restored,restarted]) {
    const [task] = session.values.get('codex.taskJournal');
    assert.equal(task.state,'completed');
    assert.equal(task.completion,undefined);
    assert.equal(session.tasks.visible()[0].state,'completed');
    const entries = session.values.get('conversations.codex').records[0].entries;
    assert.deepEqual(entries.map(e => [e.taskId,e.status,e.reply]),[
      [f.request.id,'completed','Built the schema'],
      [undefined,'completed','Found two tables.'],
    ]);
    assert.deepEqual(session.codex.entries,entries);
    assert.equal(session.workflow.state.count,1);
    assert.equal(session.workflow.state.stage,'paused');
    assert.ok(!session.workflow.authorised);
    assert.equal(session.workflow.runUntilComplete,false);
    assert.equal(session.workflow.git,undefined);
    assert.equal(session.calls.length,0);
    assert.ok(!session.chat.entries.some(e => e.reviewTask));
  }
  assert.deepEqual(methods,['thread/resume','turn/start']);
  assert.deepEqual(restarted.methods,[]);
});

test('a checkpoint cannot overwrite a replacement Work exchange', async () => {
  const f = proposal();
  const {snapshots} = traceCompletion(f);
  await f.application.run(f.request);
  await finish();
  const values = snapshots.get('checkpoint');
  const work = values.get('conversations.codex').records[0];
  Object.assign(work.entries[0],{id:'replacement',status:'completed',reply:'Newer result'});
  const warnings = [];
  const restored = reopenTask(values,message => warnings.push(message));
  await finish();
  assert.equal(warnings.length,1);
  assert.equal(restored.tasks.visible()[0].state,'unknown');
  assert.deepEqual(restored.values.get('conversations.codex').records[0],work);
  assert.deepEqual(restored.service.links,[]);
  assert.deepEqual(restored.methods,[]);
});

test('a pending terminal write delays review and a queued save cannot resurrect the checkpoint', async () => {
  const f = automated();
  const update = f.tasks.storage.update;
  /** @type {(() => void) | undefined} */
  let release;
  f.tasks.storage.update = async (key,value) => {
    if (key === 'codex.taskJournal' && value[0].state === 'completed' && !release) {
      await new Promise(resolve => { release = () => resolve(undefined); });
    }
    await update(key,value);
  };
  await f.run();
  await finish();
  assert.ok(release);
  assert.ok(f.values.get('codex.taskJournal')[0].completion);
  assert.equal(f.tasks.visible()[0].summary,undefined);
  assert.equal(f.workflow.state.stage,'working');
  assert.equal(f.reviews.length,0);
  const queued = f.tasks.save();
  release();
  await queued;
  await finish();
  assertSavedCompletion(f);
  assert.equal(f.calls.length,1);
  assert.equal(f.reviews.length,1);
});

test('unlinking after a failed terminal write survives recovery from an initially unlinked pair', async () => {
  const f = proposal();
  traceCompletion(f,'terminal');
  await f.application.run(f.request);
  await finish();
  const link = f.service.link('chat');
  assert.ok(link);
  await f.service.handle({mode:'chat',action:'unlink',linkId:link.id});
  await finish();
  assert.deepEqual(f.values.get('conversationLinks'),[]);
  const restored = reopenTask(f.values);
  await restored.tasks.reconcile();
  assert.equal(restored.tasks.visible()[0].state,'completed');
  assert.deepEqual(restored.values.get('conversationLinks'),[]);
  assert.deepEqual(restored.methods,[]);
});

test('failed and interrupted checkpoints recover locally without advancing a link', async () => {
  for (const status of ['failed','interrupted']) {
    const f = proposal();
    const {snapshots} = traceCompletion(f);
    assert.ok(f.codex.server);
    f.codex.server.request = async method => method === 'thread/start' ? {thread:{id:'thread'}} :
      {turn:{id:'turn',status,items:[],error:{message:'Stopped'}}};
    await f.application.run(f.request);
    await finish();
    const restored = reopenTask(snapshots.get('checkpoint'));
    await restored.tasks.reconcile();
    await restored.tasks.reconcile();
    assert.equal(restored.values.get('codex.taskJournal')[0].state,status);
    assert.equal(restored.codex.entries[0].status,status);
    assert.deepEqual(restored.service.links,[]);
    assert.deepEqual(restored.methods,[]);
  }
});

for (const boundary of ['checkpoint','exchange','link','terminal']) {
  test('a failed ' + boundary + ' write withholds the result and allows safe recovery', async () => {
    const f = automated();
    const {writes} = traceCompletion(f,boundary);
    const warnings = [];
    f.tasks.warn = message => warnings.push(message);
    await f.run();
    await finish();
    assert.equal(writes.at(-1),boundary);
    assert.equal(warnings.length,1);
    assert.equal(f.tasks.visible()[0].state,'unknown');
    assert.equal(f.tasks.visible()[0].summary,undefined);
    assert.equal(f.tasks.visible()[0].canShare,false);
    assert.equal(f.workflow.state.stage,'paused');
    assert.equal(f.reviews.length,0);
    assert.equal(f.calls.length,1);
    const [pending] = f.values.get('codex.taskJournal');
    assert.notEqual(pending.state,'completed');
    assert.equal(!!pending.completion,boundary !== 'checkpoint');
    if (boundary !== 'terminal') assert.equal(f.service.link('chat'),undefined);
    const restored = reopenTask(f.values);
    await restored.tasks.reconcile();
    await finish();
    assertSavedCompletion(restored);
    assert.deepEqual(restored.methods,boundary === 'checkpoint' ? ['thread/read'] : []);
    assert.equal(restored.calls.length,0);
    assert.equal(restored.workflow.state.stage,'paused');
    if (boundary === 'terminal') assert.deepEqual(restored.service.links,f.service.links);
  });
}

test('the completed task, Work exchange and link are saved when Guide starts reviewing', async () => {
  const f = automated();
  const snapshots = [];
  f.chat.connection.reply = async () => {
    snapshots.push(structuredClone(f.values));
    return JSON.stringify({decision:'complete',review:'Verified.',instructions:''});
  };
  await f.run();
  await finish();

  assert.equal(snapshots.length,1);
  const [saved] = snapshots;
  const [task] = saved.get('codex.taskJournal');
  const [work] = saved.get('conversations.codex').records;
  const [link] = saved.get('conversationLinks');
  const workflow = saved.get('guide.workflow');
  assert.equal(task.id,f.request.id);
  assert.equal(task.state,'completed');
  assert.equal(task.turnId,'turn');
  assert.equal(task.summary,f.tasks.visible()[0].summary);
  assert.equal(work.id,task.codex);
  assert.equal(work.threadId,task.threadId);
  assert.equal(work.entries.length,1);
  assert.equal(work.entries[0].taskId,task.id);
  assert.equal(work.entries[0].status,'completed');
  assert.equal(work.entries[0].reply,'Built the schema');
  assert.equal(link.chat,task.chat);
  assert.equal(link.codex,task.codex);
  assert.equal(link.chatPosition,task.index+1);
  assert.equal(workflow.link,link.id);
  assert.equal(workflow.task,task.id);
  assert.equal(workflow.count,1);
  assert.equal(workflow.stage,'reviewing');
});

test('failed and interrupted Work turns remain terminal without linking or starting Guide', async () => {
  for (const status of ['failed','interrupted']) {
    const f = automated();
    const methods = [];
    assert.ok(f.codex.server);
    f.codex.server.request = async method => {
      methods.push(method);
      if (method === 'thread/start') return {thread:{id:'thread'}};
      return {turn:{id:'turn',status,items:[]}};
    };
    await f.run();
    await finish();
    await f.tasks.handle({action:'refresh',id:f.request.id});
    assert.deepEqual(methods,['thread/start','turn/start']);
    assert.equal(f.values.get('codex.taskJournal')[0].state,status);
    assert.equal(f.stores.codex.current().entries[0].status,status);
    assert.equal(f.service.link('chat'),undefined);
    assert.equal(f.workflow.state.count,0);
    assert.equal(f.workflow.state.stage,'paused');
    assert.equal(f.reviews.length,0);
  }
});

test('repeated workflow reads return detached state without reconciling or running automation', async () => {
  let checks = 0;
  const f = automated(async () => { checks++; return {}; });
  const {workflow} = f;
  await f.run();
  workflow.pause();
  await finish();
  const snapshots = [];
  workflow.publish = snapshot => snapshots.push(snapshot);
  const saved = structuredClone(f.values);
  const version = workflow.version;
  const controller = workflow.controller = new AbortController();
  const git = workflow.git = {commitReviewed:assert.fail};
  workflow.runUntilComplete = true;
  f.chat.access = {...f.chat.access,web:false};
  for (const stage of ['working','waiting','checking','reviewing','committing','continuing','approval','paused','complete']) {
    workflow.authorised = !['paused','complete'].includes(stage);
    Object.assign(workflow.state,{stage,plan:{pending:['Original'],completed:[],notes:''}});
    const before = structuredClone(workflow.state);
    const authorised = workflow.authorised;
    workflow.sync();
    workflow.handle({action:'sync'});
    const [one,two] = snapshots.splice(0);
    assert.deepEqual(one,two);
    assert.equal(one.workflow.stage,stage);
    one.workflow.plan.pending[0] = 'Edited copy';
    assert.equal(two.workflow.plan.pending[0],'Original');
    assert.deepEqual(workflow.state,before);
    assert.equal(workflow.authorised,authorised);
    assert.equal(workflow.runUntilComplete,true);
    assert.equal(workflow.git,git);
    assert.equal(workflow.version,version);
    assert.equal(controller.signal.aborted,false);
  }
  await finish();
  assert.deepEqual(f.values,saved);
  assert.equal(checks,0);
  assert.equal(f.reviews.length,0);
  assert.equal(f.calls.length,1);
});

function handoverMessages(f, workflow = f.workflow) {
  let changes = 0;
  const handlers = require('../src/messages/conversation-handlers.cjs').createConversationHandlers({
    sessions:f,workflow,plans:f.plans,handover:f.service,isCurrent:()=>true,
    connection:f.chat.connection,chatStore:f.stores.chat,codexStore:f.stores.codex,tasks:f.application,
    assessment:null,post:null,publish:null,signInCodex:null,cancelAssessment:null,
    workspaceState:f.tasks.storage,accessKey:null,openFile:null,vscode:null,
    workflowChanged() { changes++; queueMicrotask(() => workflow.onChange()); },
  });
  return {send:handlers.handover, task:handlers.task, changes:() => changes};
}

test('sidebar cancellation invalidates approval before dispatch and stopping accepted Work pauses automation', async () => {
  const cancelled = automated();
  const first = handoverMessages(cancelled);
  await first.task({action:'cancel'});
  await first.task({...cancelled.request,action:'run',automation:cancelled.config});
  assert.equal(cancelled.messages.at(-1).type,'taskError');
  assert.equal(cancelled.workflow.state,undefined);
  assert.equal(cancelled.calls.length,0);

  const f = automated();
  const {task} = handoverMessages(f);
  const accepted = task({...f.request,action:'run',automation:f.config});
  assert.equal(f.workflow.state.stage,'working');
  await task({action:'stop',id:f.request.id});
  await accepted;
  await finish();
  assert.equal(f.messages.filter(message => message.type === 'taskAccepted').length,1);
  assert.equal(f.tasks.visible()[0].state,'interrupted');
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.workflow.authorised,false);
  assert.equal(f.calls.length,0);
  assert.equal(f.reviews.length,0);
});

async function waitingReview() {
  let checks = 0;
  const f = automated(async () => { checks++; return {advice:{effort:'low'}}; });
  const review = f.chat.connection.reply;
  /** @type {((reply:string)=>void) | undefined} */
  let release;
  f.chat.connection.reply = () => new Promise(resolve => { release = resolve; });
  await f.run();
  assert.ok(f.chat.send('What is a ledger?', 'low'));
  await finish();
  f.workflow.sync();
  assert.equal(f.workflow.state.stage,'waiting');
  assert.ok(!f.chat.entries.some(entry => entry.reviewTask === f.request.id));

  assert.ok(release);
  f.chat.connection.reply = review;
  release('A record of transactions.');
  await finish();
  assert.equal(f.reviews.length,0);
  return {f,checks:() => checks};
}

test('shared context reads leave waiting automation and consent intact, even with changed permissions', async () => {
  const {f,checks} = await waitingReview();
  const {send,changes} = handoverMessages(f);
  const linkId = f.service.link('chat').id;
  const before = structuredClone(f.workflow.state);
  const saved = structuredClone(f.values);
  assert.equal(before.stage,'waiting');
  for (const mode of ['chat','codex']) {
    if (mode === 'codex') f.chat.access = {...f.chat.access,web:!f.chat.access.web};
    for (let i = 0; i < 2; i++) {
      await send({action:'shared',mode,linkId});
      assert.equal(f.messages.at(-1).type,'handoverShared');
    }
    await send({action:'shared',mode,linkId:'stale'});
    assert.equal(f.messages.at(-1).type,'handoverError');
    await finish();
    assert.equal(changes(),0);
    assert.equal(checks(),0);
    assert.equal(f.reviews.length,0);
    assert.equal(f.calls.length,1);
    assert.equal(f.workflow.authorised,true);
    assert.deepEqual(f.workflow.state,before);
    assert.deepEqual(f.values,saved);
  }
  await send({action:'share',mode:'chat',linkId});
  assert.equal(changes(),1);
  assert.equal(f.workflow.state.stage,'paused');
  assert.ok(!f.workflow.authorised);
});

test('cancelling a handover preview releases a waiting review exactly once', async () => {
  const {f,checks} = await waitingReview();
  const {send,changes} = handoverMessages(f);
  await send({action:'share',mode:'chat',linkId:f.service.link('chat').id});
  assert.equal(changes(),1);
  assert.equal(f.workflow.state.stage,'waiting');
  await send({action:'cancel',mode:'chat'});
  await send({action:'cancel',mode:'chat'});
  await finish();
  assert.equal(changes(),2);
  assert.equal(checks(),1);
  assert.equal(f.reviews.length,1);
  assert.equal(f.workflow.state.stage,'approval');
});

test('snapshot requests leave an idle review waiting until a session change triggers it once', async () => {
  const {f,checks} = await waitingReview();
  f.workflow.sync();
  f.workflow.sync();
  await finish();
  assert.equal(checks(),0);
  assert.equal(f.reviews.length,0);
  assert.equal(f.workflow.state.stage,'waiting');
  f.workflow.reconcile();
  assert.equal(f.workflow.state.stage,'waiting');
  f.workflow.onChange();
  f.workflow.onChange();
  await finish();
  assert.equal(checks(),1);
  assert.equal(f.reviews.length,1);
  assert.equal(f.chat.entries.at(-1).reviewTask,f.request.id);
  assert.equal(f.workflow.state.stage,'approval');
  assert.equal(f.calls.length,1);
});

test('automated Guide review assesses the result once and waits for the next approved Work task',async () => {
  const f = automated();
  assert.equal(f.tasks.preview?.attachment.text,'User\nChoose storage');
  await f.run();
  await finish();
  assert.equal(f.workflow.state.stage,'approval');
  assert.equal(f.reviews.length,1);
  const review = f.reviews[0];
  assert.equal(review.effort,'high');
  assert.deepEqual(review.access,f.chat.access);
  assert.equal(review.history.filter(m => m.content.includes('Codex task result ·')).length,1);
  assert.equal(f.chat.entries.at(-1).instructions,'Add a list view.');
  await f.tasks.handle({action:'refresh',id:f.request.id});
  f.workflow.sync();
  assert.equal(f.reviews.length,1);
  assert.equal(f.calls.length,1);
  f.application.review(3);
  const preview = f.messages.at(-1);
  assert.equal(preview.options[0].value,'current');
  assert.equal(preview.instructions,'Add a list view.');
  assert.equal(f.calls.length,1);
  f.tasks.prepare({token:preview.token,destination:'current',indices:[3],format:'original'});
  f.chat.connection.reply = async () => '{"decision":"complete","review":"Tracker complete.","instructions":""}';
  await f.application.run({id:f.tasks.preview.id,draft:'Add a list view.',effort:'low',automation:f.config});
  await finish();
  assert.equal(f.workflow.state.count,2);
  assert.equal(f.workflow.state.stage,'complete');
  assert.equal(f.chat.entries.at(-1).proposal,false);
  assert.equal(f.calls.length,2);
});

test('review falls back to the confirmed effort, stale permission and private task requests are rejected',async () => {
  const f = automated(async () => ({advice:{effort:'unsupported'}}));
  await assert.rejects(f.application.run({...f.request,share:false,automation:f.config}));
  assert.equal(f.calls.length,0);
  await f.run();
  await finish();
  assert.equal(f.reviews[0].effort,'low');
  assert.equal(f.chat.entries.at(-1).fallback,true);
  f.chat.access = {...f.chat.access, web:false};
  const version = f.workflow.version;
  f.workflow.sync();
  f.workflow.sync();
  assert.equal(f.workflow.version,version);
  assert.equal(f.workflow.state.stage,'approval');
  assert.ok(f.workflow.authorised);
  f.workflow.onChange();
  assert.equal(f.workflow.state.stage,'paused');
  assert.throws(() => f.workflow.validate(f.config,true));
});

test('clarification pauses before review and restart never authorises replay',async () => {
  const f = automated(async () => ({advice:{question:'Which storage format?'}}));
  await f.run();
  await finish();
  assert.equal(f.workflow.state.reason,'Which storage format?');
  assert.equal(f.reviews.length,0);
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,checker:() => null,publish:() => {},warn:assert.fail});
  restored.sync();
  assert.equal(restored.state.stage,'paused');
  assert.equal(f.calls.length,1);
});

test('pause invalidates an outstanding adaptive check even if its provider responds late',async () => {
  /** @type {((value:object)=>void)|undefined} */
  let release;
  const f = automated(() => new Promise(done => {release=done;}));
  await f.run();
  await finish();
  f.workflow.pause();
  assert.ok(release);
  release({advice:{effort:'high'}});
  await finish();
  assert.equal(f.reviews.length,0);
  assert.equal(f.workflow.state.stage,'paused');
});

test('invalid automatic review stays visible without authorising a proposal',async () => {
  const f = automated();
  f.config.adaptive = false;
  f.chat.connection.reply = async () => 'Incomplete evidence';
  await f.run();
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.chat.entries.at(-1).reply,'Incomplete evidence');
  assert.ok(!f.chat.entries.at(-1).proposal);
  assert.equal(f.calls.length,1);
});

test('pausing during Work leaves the task running and resume reviews it exactly once',async () => {
  const f = automated();
  await f.run();
  const id = f.workflow.state.id;
  f.workflow.handle({action:'pause',id});
  await finish();
  assert.equal(f.tasks.visible()[0].state,'completed');
  assert.equal(f.workflow.state.count,1);
  assert.equal(f.reviews.length,0);
  f.workflow.handle({action:'resume',id,config:f.config});
  await finish();
  assert.equal(f.reviews.length,1);
  assert.equal(f.workflow.state.stage,'approval');
  f.workflow.handle({action:'pause',id});
  f.workflow.handle({action:'resume',id,config:f.config});
  await finish();
  assert.equal(f.reviews.length,1);
  assert.equal(f.calls.length,1);
});

test('a failed review can be retried without repeating execution and a blocker pauses it',async () => {
  const f = automated();
  f.chat.connection.reply = async () => { throw Error('offline'); };
  await f.run();
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.chat.entries.at(-1).status,'failed');
  f.chat.connection.reply = async () => '{"decision":"blocked","review":"Which checks are required?","instructions":""}';
  f.workflow.handle({action:'resume',id:f.workflow.state.id,config:f.config});
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.chat.entries.at(-1).decision,'blocked');
  assert.equal(f.calls.length,1);
});

test('a corrected proposal never runs automatically, including after a restart',async () => {
  const f = automated();
  f.chat.connection.reply = async () => '{"decision":"correct","review":"Coverage missing","instructions":"Add tests."}';
  await f.run();
  await finish();
  assert.equal(f.chat.entries.at(-1).decision,'correct');
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,checker:() => null,publish:() => {},warn:assert.fail});
  restored.sync();
  assert.equal(restored.state.stage,'paused');
  restored.handle({action:'resume',id:restored.state.id,config:{...f.config,version:restored.version}});
  await finish();
  assert.equal(restored.state.stage,'approval');
  assert.equal(f.chat.entries.length,4);
  assert.equal(f.calls.length,1);
});

test('context can be brought into an unlinked destination without sending', () => {
  const f = fixture();
  const selection = f.select('codex','bring');
  assert.deepEqual(selection.indices,[0,2]);
  f.service.attach(selection);
  assert.equal(f.service.pending.source,'chat');
  assert.equal(f.calls.length,0);
});

const trackerPlan = () => ({pending:['Create schema and test migration','Show saved items in list'],notes:'SQLite only'});
const trackerEvidence = {milestoneMet:true,evidence:'Migration test passed.',documentation:'README updated.'};

test('a plan advances one reviewed milestone, survives restart and waits for explicit approval',async () => {
  const checks = [];
  const f = automated(async (...args) => { checks.push(args[0]); return {advice:{effort:'low'}}; });
  const config = {...f.config,plan:trackerPlan()};
  const results = [];
  f.chat.connection.reply = async (model,history) => {
    assert.equal(history.length,1);
    results.push(history.at(-1).content);
    return JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready.',instructions:'Show saved items.'});
  };
  await f.application.run({...f.request,automation:config});
  await finish();
  assert.match(f.calls[0].input[0].text,/Create schema and test migration/);
  assert.doesNotMatch(f.calls[0].input[0].text,/SQLite only|Show saved items in list/);
  assert.match(f.calls[0].input[0].text,/edits are not approved/);
  assert.match(checks[0].draft,/Create schema and test migration/);
  assert.doesNotMatch(checks[0].draft,/SQLite only|Show saved items in list/);
  assert.match(results[0],/SQLite only/);
  assert.equal(f.workflow.state.stage,'approval');
  assert.deepEqual(f.workflow.state.plan.pending,['Show saved items in list']);
  assert.equal(f.workflow.state.plan.completed[0].evidence,trackerEvidence.evidence);
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,checker:()=>null,publish:()=>{},warn:assert.fail});
  restored.sync();
  assert.equal(restored.state.stage,'paused');
  assert.deepEqual(restored.state.plan,f.workflow.state.plan);
  const markdown = restored.exportPlan(restored.state.id);
  assert.ok(markdown);
  assert.match(markdown,/\[x\] Create schema/);
  assert.match(markdown,/\[ \] Show saved items/);
  assert.match(markdown,/README updated/);
  assert.equal(restored.exportPlan('other'),undefined);
  assert.equal(f.calls.length,1);
  f.application.review(3);
  f.tasks.prepare({token:f.messages.at(-1).token,destination:'current',indices:[3],format:'original'});
  const next = {...config,planTask:f.workflow.state.task,plan:{pending:['Show saved items in list'],notes:'SQLite only'}};
  assert.ok(f.tasks.preview);
  const request = {id:f.tasks.preview.id,draft:'Show saved items.',effort:'low',automation:next};
  await assert.rejects(f.application.run({...request,automation:config}),/plan changed/);
  assert.equal(f.calls.length,1);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'complete',review:'Complete.',instructions:''});
  await f.application.run(request);
  await finish();
  assert.equal(f.workflow.state.stage,'complete');
  assert.equal(f.workflow.state.plan.completed.length,2);
  assert.equal(f.workflow.state.plan.pending.length,0);
  assert.equal(f.calls.length,2);
});

test('corrections, missing evidence and premature completion leave milestones outstanding',async () => {
  for (const result of [
    {...trackerEvidence,decision:'complete',instructions:''},
    {...trackerEvidence,decision:'propose',evidence:'',instructions:'Skip this step'},
    {...trackerEvidence,decision:'correct',milestoneMet:false,instructions:'Fix the test'},
    {...trackerEvidence,decision:'blocked',milestoneMet:false,instructions:''},
  ]) {
    const f = automated();
    f.chat.connection.reply = async () => JSON.stringify({...result,review:'Not finished'});
    await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan()}});
    await finish();
    assert.equal(f.workflow.state.stage,result.decision === 'correct' ? 'approval' : 'paused');
    assert.equal(f.workflow.state.plan.completed.length,0);
    assert.equal(f.workflow.state.plan.pending.length,2);
    assert.equal(f.workflow.state.count,1);
    assert.equal(f.calls.length,1);
  }
});

test('malformed plans are rejected before dispatch and completed evidence cannot be injected',async () => {
  const f = automated();
  for (const pending of [[],[''],['a'.repeat(301)],Array(31).fill('one')]) {
    await assert.rejects(f.application.run({...f.request,automation:{...f.config,plan:{pending,notes:''}}}),/milestones/);
  }
  assert.equal(f.calls.length,0);
  const forged = {...f.config,plan:{...trackerPlan(),completed:['fake']}};
  await f.application.run({...f.request, guidance:true, automation:forged});
  await finish();
  assert.equal(f.workflow.state.plan.completed.length,0);
  assert.match(f.calls[0].input[0].text,/user approved changes/);
});

test('switching pairs preserves a paused plan and its evidence, without restoring approval',async () => {
  const f = automated();
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready.',instructions:'Show items.'});
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan()}});
  await finish();
  const {chat,codex} = f.service.stores;
  const first = f.workflow.state;
  chat.activeId = 'second-guide';
  codex.activeId = 'second-work';
  f.workflow.onChange();
  f.workflow.accepted({chat:chat.activeId,codex:codex.activeId,id:'second-task'},
    f.workflow.prepare(chat.activeId,codex.activeId,{...f.config,plan:{pending:['Add a filter'],notes:''}},undefined,undefined));
  await f.workflow.store.tail;
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,checker:()=>null,publish:()=>{},warn:assert.fail});
  restored.sync();
  assert.equal(restored.state.plan.pending[0],'Add a filter');
  assert.equal(restored.exportPlan(first.id),undefined);
  chat.activeId = first.chat;
  codex.activeId = first.codex;
  restored.sync();
  const {send,changes} = handoverMessages(f,restored);
  for (const mode of ['chat','codex']) {
    await send({action:'shared',mode,linkId:first.link});
    assert.equal(f.messages.at(-1).type,'handoverShared');
  }
  assert.equal(changes(),0);
  assert.equal(restored.state.plan.pending[0],'Add a filter');
  assert.equal(restored.otherPlans[0].id,first.id);
  restored.onChange();
  assert.equal(restored.state.id,first.id);
  assert.equal(restored.state.plan.completed[0].evidence,trackerEvidence.evidence);
  assert.equal(restored.state.stage,'paused');
  assert.ok(!restored.authorised);
  restored.handle({action:'end',id:first.id});
  await restored.store.tail;
  chat.activeId = 'second-guide';
  codex.activeId = 'second-work';
  restored.onChange();
  assert.equal(restored.state.plan.pending[0],'Add a filter');
  await restored.clear();
  assert.equal(f.tasks.storage.get('guide.workflow'),undefined);
  assert.equal(f.calls.length,1);
});

test('Resume reconciles a paused plan and later direct Work without replaying tasks or sharing raw exchanges', async () => {
  const f = automated();
  const plan = trackerPlan();
  plan.pending.push('Export list');
  await f.application.run({...f.request,automation:{...f.config,plan}});
  f.workflow.pause();
  await finish();
  const {id,task} = f.workflow.state;
  f.chat.entries.push({reviewTask:task,status:'interrupted',draft:'Review',reply:''});
  f.codex.entries.push(
    {...completed('private','private'),id:'other',taskId:'unshared',activities:[{kind:'files',status:'completed',lines:['private.js']}]},
    {...completed('private','private'),id:'broken',status:'failed'},
    {...completed('private draft','private reply'),id:'direct',activities:[
      {kind:'command',status:'completed',exitCode:0,lines:['private command']},
      {kind:'files',status:'completed',lines:['list.js']}]});
  const snapshots = [];
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,checker:()=>null,
    publish:s => snapshots.push(s),warn:assert.fail});
  restored.sync();
  const {followUps,version} = snapshots.at(-1);
  assert.equal(followUps.length,1);
  assert.match(followUps[0],/list.js/);
  assert.doesNotMatch(followUps[0],/private/);
  const config = {...f.config,adaptive:false,version,plan,planTask:task};
  restored.handle({action:'resume',id,config:{...config,followUps:['wrong']}});
  assert.match(restored.state.reason,/Work changed/);
  const prompts = [];
  f.chat.connection.reply = async (_,history) => {
    prompts.push(history.at(-1).content);
    return JSON.stringify({decision:'propose',review:'Two done',instructions:'Export list',nextTitle:plan.pending[2],
      milestones:plan.pending.slice(0,2).map(title => ({title,...trackerEvidence}))});
  };
  restored.handle({action:'resume',id,config:{...config,followUps}});
  await finish();
  assert.match(prompts[0],/list.js/);
  assert.doesNotMatch(prompts[0],/private/);
  assert.equal(restored.state.stage,'approval');
  assert.deepEqual(restored.state.plan.pending,['Export list']);
  assert.equal(restored.state.plan.completed.length,2);
  assert.match(restored.exportPlan(id) ?? '',/\[x\] Show saved items/);
  restored.pause();
  restored.handle({action:'resume',id,config:{...config,plan:restored.state.plan}});
  await finish();
  assert.equal(prompts.length,1);
  assert.equal(restored.state.plan.completed.length,2);
  assert.equal(f.calls.length,1);
});

test('a later direct turn allows a fresh review after approval without sharing its summary by default', async () => {
  const f = automated();
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready',instructions:'Show items'});
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan()}});
  await finish();
  const {id,task,plan} = f.workflow.state;
  f.workflow.pause();
  f.codex.entries.push({...completed('secret','Tests passed.'),id:'later',activities:[{kind:'files',status:'completed',lines:['secret.js']}]});
  let prompt = '';
  f.chat.connection.reply = async (_,history) => {
    prompt = history.at(-1).content;
    return JSON.stringify({decision:'complete',review:'Done',instructions:'',milestones:[{title:plan.pending[0],...trackerEvidence}]});
  };
  f.workflow.handle({action:'resume',id,config:{...f.config,planTask:task,plan}});
  await finish();
  assert.match(prompt,/Reconcile/);
  assert.doesNotMatch(prompt,/secret|Tests passed/);
  assert.equal(f.workflow.state.stage,'complete');
  assert.equal(f.workflow.state.plan.completed.length,2);
  assert.equal(f.calls.length,1);
});

test('recovery rejects skipped milestones, unsupported evidence and mismatched next tasks atomically', () => {
  const {parseReview} = require('../src/workflow/workflow-review.cjs');
  const plan = trackerPlan();
  const [a,b] = plan.pending.map(title => ({title,...trackerEvidence}));
  for (const result of [
    {milestones:[b]}, {milestones:[a,a]}, {milestones:[a,{...b,evidence:''}]},
    {milestones:[a,{...b,documentation:''}]}, {milestones:[{...a,milestoneMet:false},b]},
    {milestones:[a]}, {milestones:[a],decision:'propose',instructions:'Skip',nextTitle:a.title},
  ]) {
    const entry = {reply:JSON.stringify({decision:'complete',review:'Done',instructions:'',...result}),decision:''};
    parseReview(entry,plan,true);
    assert.equal(entry.decision,'');
  }
});

test('a blocked recovery keeps verified progress and retries only outstanding milestones', async () => {
  const f = automated();
  const config = {...f.config,plan:trackerPlan()};
  await f.application.run({...f.request,automation:config});
  f.workflow.pause();
  await finish();
  const w = f.workflow.state;
  const resume = () => f.workflow.handle({action:'resume',id:w.id,config:{...config,planTask:w.task,plan:w.plan}});
  f.chat.connection.reply = async () => JSON.stringify({decision:'blocked',review:'Which list?',instructions:'',
    milestones:[{title:w.plan.pending[0],...trackerEvidence},
      {title:w.plan.pending[1],...trackerEvidence,milestoneMet:false,evidence:'List unavailable'}]});
  resume();
  await finish();
  assert.equal(w.stage,'paused');
  assert.equal(w.plan.completed.length,1);
  assert.equal(w.plan.last.evidence,'List unavailable');
  f.chat.connection.reply = async () => JSON.stringify({decision:'complete',review:'Verified',instructions:'',
    milestones:[{title:w.plan.pending[0],...trackerEvidence}]});
  resume();
  await finish();
  assert.equal(w.stage,'complete');
  assert.equal(w.plan.last,undefined);
  assert.equal(w.plan.completed.length,2);
  assert.equal(f.calls.length,1);
});

function projectFixture(t) {
  const fs = require('node:fs');
  const root = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'conatus-plan-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {ProjectPlans} = require('../src/workflow/project-plans.cjs');
  const plans = new ProjectPlans(()=>root,()=>false,()=> 'a'.repeat(40));
  const f = automated();
  f.workflow.plans = plans;
  return {...f,plans,fs};
}

test('a restart can carry a reviewed checkpoint into a fresh Work thread with renewed consent',async t => {
  const f = projectFixture(t);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready.',instructions:'Show saved items.'});
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan()}});
  await finish();
  const old = f.workflow.state;
  assert.equal(old.stage,'approval');
  const application = new WorkflowApplication(f.tasks,{storage:f.tasks.storage,plans:f.plans,
    checker:()=>null,publish:()=>{},warn:assert.fail});
  const {workflow} = application;
  workflow.sync();
  assert.equal(workflow.state.stage,'paused');
  application.review(3);
  const {token,options} = f.messages.at(-1);
  assert.equal(options[0].value,'current');
  assert.equal(options.find(o=>o.value === 'checkpoint').replace,true);
  const selection = {token,destination:'checkpoint',indices:[3],format:'original'};
  assert.throws(()=>f.tasks.prepare(selection),/Confirm/);
  f.tasks.prepare({...selection,replace:true});
  const {attachment,id} = f.messages.at(-1);
  assert.match(attachment.text,/Migration test passed/);
  assert.match(attachment.text,/SQLite only/);
  assert.doesNotMatch(attachment.text,/Built the schema|private|Use a ledger/);
  const request = {id,draft:'Show saved items.',effort:'low'};
  await assert.rejects(application.run(request),/saved plan/);
  const automation = {...f.config,version:workflow.version,planTask:old.task,
    plan:{notes:old.plan.notes,pending:old.plan.pending}};
  await assert.rejects(application.run({...request,automation:{...automation,planTask:'other'}}),/plan changed/);
  const saved = workflow.state.project;
  workflow.state.project = {...saved,hash:'changed'};
  await assert.rejects(application.run({...request,automation}),/saved plan/);
  workflow.state.project = saved;
  assert.equal(f.calls.length,1);
  assert.ok(f.codex.server);
  const server = f.codex.server.request;
  f.codex.server.request = async (method,params) => method === 'thread/start' ?
    {thread:{id:'fresh'}} : server(method,params);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'complete',review:'Done.',instructions:''});
  await application.run({...request,automation});
  await finish();
  assert.equal(f.calls[1].threadId,'fresh');
  assert.match(f.calls[1].input[0].text,/Migration test passed/);
  assert.equal(f.stores.codex.records.get(old.codex).threadId,'thread');
  assert.notEqual(workflow.state.codex,old.codex);
  assert.equal(f.service.link('chat').codex,workflow.state.codex);
  assert.equal(workflow.state.id,old.id);
  assert.equal(workflow.state.count,2);
  assert.equal(workflow.state.stage,'complete');
  assert.equal(workflow.state.plan.completed.length,2);
  assert.equal(workflow.runUntilComplete,false);
});

test('Resume after a plan write and interrupted workspace save records Work once', async t => {
  const f = projectFixture(t);
  const plan = trackerPlan();
  const update = f.tasks.storage.update;
  const snapshots = [];
  f.tasks.storage.update = async (key,value) => {
    if (key === 'guide.workflow' && !value?.logged) snapshots.push(structuredClone(value));
    return update(key,value);
  };
  await f.application.run({...f.request,automation:{...f.config,plan}});
  f.workflow.pause();
  await finish();
  const previous = snapshots.at(-1);
  const {id,task,project} = previous;
  assert.equal(previous.count,0);
  assert.notEqual(f.plans.read(project.name).project.hash,project.hash);
  f.values.set('guide.workflow',previous);
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,plans:f.plans,
    checker:()=>null,publish:()=>{},warn:assert.fail});
  restored.handle({action:'resume',id,config:{...f.config,version:restored.version,plan,planTask:task}});
  await finish();
  assert.equal(f.reviews.length,1);
  assert.equal(f.plans.read(project.name).activity.match(/^### Work ·/gm)?.length,1);
  const saved = f.values.get('guide.workflow');
  assert.equal(saved.count,1);
  assert.equal(saved.logged,task);
  assert.equal(f.calls.length,1);
});

test('concurrent refreshes recover a unique Work result once and leave automation paused', async t => {
  const f = projectFixture(t);
  const methods = [];
  const items = [{id:'u',type:'userMessage',clientId:f.request.id},
    {id:'a',type:'agentMessage',text:'Tests passed.'}];
  const turns = ['first','second'].map(id => ({id,status:'completed',items}));
  assert.ok(f.codex.server);
  f.codex.server.request = async method => {
    methods.push(method);
    if (method === 'thread/start') return {thread:{id:'thread'}};
    if (method === 'thread/read') return {thread:{id:'thread',turns}};
    throw Error('Lost connection');
  };
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan(),runUntilComplete:true}});
  await finish();
  const refresh = () => f.tasks.handle({action:'refresh',id:f.request.id});
  await refresh();
  assert.equal(f.tasks.visible()[0].state,'unknown');
  assert.equal(f.service.link('chat'),undefined);
  assert.equal(f.workflow.state.count,0);

  turns.pop();
  await Promise.all([refresh(),refresh()]);
  await refresh();
  await finish();
  assert.deepEqual(methods,['thread/start','turn/start','thread/read','thread/read']);
  const [task] = f.values.get('codex.taskJournal');
  assert.equal(task.state,'completed');
  assert.equal(task.turnId,'first');
  assert.equal(f.stores.codex.current().entries[0].reply,'Tests passed.');
  assert.equal(f.service.link('chat').codex,task.codex);
  const saved = f.values.get('guide.workflow');
  assert.equal(saved.count,1);
  assert.equal(saved.stage,'paused');
  const doc = f.plans.read(saved.project.name);
  assert.equal(doc.activity.match(/^### Work ·/gm)?.length,1);
  assert.deepEqual(doc.plan.pending,trackerPlan().pending);
  assert.equal(f.reviews.length,0);
});

test('project plan survives history clearing and continues via a new, explicitly approved proposal', async t => {
  const f = projectFixture(t);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready',instructions:'Show items'});
  await f.application.run({...f.request,automation:{...f.config,planTitle:'List tracker',plan:trackerPlan()}});
  await finish();
  const [name] = f.plans.list();
  assert.equal(name,'list-tracker.md');
  const doc = f.plans.read(name);
  assert.ok(f.calls[0].input[0].text.includes('docs/plans/' + name));
  assert.deepEqual(doc.plan.pending,['Show saved items in list']);
  assert.match(doc.activity,/HEAD at recording · a{40}/);
  assert.equal(doc.plan.completed[0].evidence,trackerEvidence.evidence);
  const stored = f.values.get('guide.workflow');
  assert.equal(stored.plan,undefined);
  assert.equal(stored.goal,undefined);
  assert.equal(stored.project.name,name);
  const restored = createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,plans:f.plans,
    checker:()=>null,publish:()=>{},warn:assert.fail});
  assert.equal(restored.state.stage,'paused');
  assert.deepEqual(restored.state.plan.pending,doc.plan.pending);
  await f.workflow.clear();
  await f.service.clearHistory();
  await f.tasks.clear();
  f.workflow.offer(doc.project);
  assert.equal(f.calls.length,1);
  const index = f.chat.entries.length-1;
  f.application.review(index);
  const preview = f.messages.at(-1);
  assert.equal(preview.project.project.name,name);
  f.tasks.prepare({token:preview.token,destination:'current',indices:[index],format:'original'});
  f.chat.connection.reply = async (_,history) => {
    assert.match(history.at(-1).content,/Migration test passed/);
    return JSON.stringify({...trackerEvidence,decision:'complete',review:'Complete',instructions:''});
  };
  assert.ok(f.tasks.preview);
  await f.application.run({id:f.tasks.preview.id,draft:'Show saved items',effort:'low',
    automation:{...f.config,plan:{pending:doc.plan.pending,notes:doc.plan.notes}}});
  await finish();
  assert.equal(f.workflow.state.stage,'complete');
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.plans.list(),[]);
  assert.equal(f.plans.read(name).plan.completed.length,2);
  assert.throws(()=>f.workflow.offer(f.plans.read(name).project),/complete/);
});

test('a concurrent edit during Guide review pauses without applying stale progress', async t => {
  const f = projectFixture(t);
  f.workflow.warn = () => {};
  f.chat.connection.reply = async () => {
    const doc = f.plans.read(f.plans.list()[0]);
    f.fs.appendFileSync(doc.file,'\nManual decision\n');
    return JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready',instructions:'Show items'});
  };
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan()}});
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.workflow.state.plan.completed.length,0);
  assert.match(f.plans.read(f.plans.list()[0]).activity,/Manual decision/);
  assert.equal(f.calls.length,1);
});

test('editing a saved plan after preview prevents dispatch until a fresh review', async t => {
  const f = projectFixture(t);
  f.service.clear();
  f.plans.save({goal:f.config.goal,plan:{...trackerPlan(),completed:[]}});
  const doc = f.plans.read(f.plans.list()[0]);
  f.workflow.offer(doc.project);
  const index = f.chat.entries.length-1;
  f.application.review(index);
  const {token} = f.messages.at(-1);
  f.tasks.prepare({token,destination:'current',indices:[index],format:'original'});
  assert.ok(f.tasks.preview);
  f.fs.appendFileSync(doc.file,'\nNew constraint\n');
  await assert.rejects(f.application.run({id:f.tasks.preview.id,draft:doc.plan.pending[0],effort:'low',
    automation:{...f.config,plan:trackerPlan()}}),/plan changed/);
  assert.equal(f.calls.length,0);
  assert.match(f.plans.read(doc.project.name).activity,/New constraint/);
});

test('resuming a legacy paused plan migrates reviewed progress and records a failed check without advancing', async t => {
  const f = projectFixture(t);
  f.workflow.plans = undefined;
  const plan = trackerPlan();
  await f.application.run({...f.request,automation:{...f.config,plan}});
  f.workflow.pause();
  await finish();
  f.workflow.plans = f.plans;
  const w = f.workflow.state;
  f.tasks.tasks.at(-1).summary = 'Observed · npm run check · exit 1 (failed)';
  f.chat.connection.reply = async () => JSON.stringify({decision:'correct',review:'Fix the migration',
    instructions:'Correct the failing verification',nextTitle:plan.pending[0],
    milestones:[{title:plan.pending[0],...trackerEvidence,milestoneMet:false,evidence:'Check failed'}]});
  f.workflow.handle({action:'resume',id:w.id,config:{...f.config,plan,planTask:w.task}});
  await finish();
  const doc = f.plans.read(w.project.name);
  assert.deepEqual(doc.plan.pending,plan.pending);
  assert.match(doc.activity,/exit 1/);
  assert.match(doc.activity,/Correct the failing verification/);
  assert.equal(doc.plan.last?.evidence,'Check failed');
  assert.equal(f.calls.length,1);
});

test('run until complete chains verified milestones in the same thread without inheriting guidance approval', async t => {
  const f = projectFixture(t);
  const {Metrics} = require('../src/usage/metrics.cjs');
  const metrics = new Metrics(f.tasks.storage,()=>{},assert.fail);
  f.chat.metrics = f.codex.metrics = metrics;
  let used = 10;
  const resetsAt = Math.floor(Date.now()/1000)+3600;
  f.codex.allowance = metrics.readAllowance = async () => ({
    windowDurationMins:10080,usedPercent:used++,resetsAt,privateData:'omit',
  });
  const plan = trackerPlan();
  plan.pending.push('Verify the tracker');
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',
    ...(f.calls.length === 3 ? {decision:'complete',instructions:''} : {decision:'propose',instructions:'Check accessibility.'})});
  await f.application.run({...f.request,guidance:true,automation:{...f.config,plan,runUntilComplete:true}});
  await finish();
  const w = f.workflow.state;
  assert.equal(w.stage,'complete');
  assert.equal(w.count,3);
  assert.equal(f.calls.length,3);
  assert.deepEqual(f.codex.entries.slice(-2).map(e=>e.draft),plan.pending.slice(1));
  assert.match(f.calls[1].input[0].text,/Check accessibility/);
  assert.match(f.calls[1].input[0].text,/edits are not approved/);
  assert.ok(f.tasks.tasks.every(r=>r.threadId === 'thread' && r.effort === 'low' && r.share));
  assert.equal(f.plans.read(w.project.name).plan.completed.length,3);
  const turns = metrics.rows.filter(row=>row.kind !== 'check');
  assert.deepEqual(turns.map(row=>row.step),[1,1,2,2,3,3]);
  assert.deepEqual(turns.map(row=>row.weekly),[10,11,12,13,14,15].map(used=>({used,reset:resetsAt})));
  assert.ok(turns.every(row=>row.workflow === w.id));
  assert.equal(turns.at(-1).planComplete,true);
  assert.equal(f.workflow.runUntilComplete,false);
});

test('automatic continuation requires a plan and verified forward progress', async () => {
  for (const decision of ['propose','correct','blocked']) {
    const f = automated();
    const config = {...f.config,runUntilComplete:true};
    await assert.rejects(f.application.run({...f.request,automation:config}),/milestone plan/);
    f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,milestoneMet:false,decision,
      review:'Needs work.',instructions:decision === 'blocked' ? '' : 'Try again.'});
    await f.application.run({...f.request,automation:{...config,plan:trackerPlan()}});
    await finish();
    assert.equal(f.workflow.runUntilComplete,false);
    assert.equal(f.workflow.state.stage,decision === 'blocked' ? 'paused' : 'approval');
    assert.equal(f.calls.length,1);
  }
});

test('a checklist proposal without verification evidence pauses before dispatch', async () => {
  const f = automated();
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready.',evidence:''});
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan(),runUntilComplete:true}});
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.match(f.workflow.state.reason,/evidence must be a non-empty string/);
  assert.deepEqual(f.workflow.state.plan.completed,[]);
  assert.equal(f.calls.length,1);
});

test('pause or a changed Work model between review and dispatch stops continuation', async () => {
  for (const pause of [true,false]) {
    const f = automated();
    f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready.',instructions:'Show items.'});
    f.workflow.publish = ({workflow}) => {
      if (workflow?.stage !== 'continuing') return;
      if (pause) f.workflow.pause();
      else f.codex.model = {id:'different',efforts:['low']};
    };
    await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan(),runUntilComplete:true}});
    await finish();
    assert.equal(f.calls.length,1);
    assert.equal(f.workflow.state.stage,'paused');
    assert.equal(f.workflow.runUntilComplete,false);
  }
});

test('failed verification stops automatic advancement before Guide marks the milestone met', async () => {
  const f = automated();
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan(),runUntilComplete:true}});
  f.codex.entries.at(-1).activities.push({kind:'command',lines:['npm test'],status:'failed',exitCode:1});
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.match(f.workflow.state.reason,/verification/);
  assert.equal(f.reviews.length,0);
});

test('verification considers the latest exit for each recognised check and reported failures', () => {
  const {failedVerification} = require('../src/usage/task-result.cjs');
  const check = (command,exitCode) => ({kind:'command',lines:[command],status:'completed',exitCode});
  const activities = [check('npm test',1),check('npm run typecheck',0)];
  assert.equal(failedVerification({activities}),true);
  activities.push(check('npm test',0));
  assert.equal(failedVerification({activities}),false);
  assert.equal(failedVerification({activities,status:'completed',reply:'Tests: 14 passed, 1 failed'}),true);
});

test('final review receives bundle evidence and resolved retries before closing the saved plan', async t => {
  const f = projectFixture(t);
  const plan = {pending:['Reorganise directories'],notes:'Check tests and bundle'};
  let prompt = '';
  f.chat.connection.reply = async (model,history) => {
    prompt = history.at(-1).content;
    const verified = prompt.includes('Observed · npm run bundle · exit 0') &&
      prompt.includes('Observed · npm test · exit 0') && !prompt.includes('Outstanding ·');
    return JSON.stringify({...trackerEvidence,milestoneMet:verified,decision:verified ? 'complete' : 'blocked',
      review:verified ? 'Verified.' : 'Missing checks.',evidence:'Tests and bundle passed.',instructions:''});
  };
  await f.application.run({...f.request,automation:{...f.config,plan,runUntilComplete:true}});
  const command = (text,exitCode) => ({kind:'command',lines:[text],status:exitCode ? 'failed' : 'completed',exitCode});
  f.codex.entries.at(-1).activities.push(command('npm test',1),command('npm test',0),
    command("/bin/zsh -lc 'npm run bundle'",0));
  await finish();
  assert.match(prompt,/Observed · npm run bundle · exit 0/);
  assert.doesNotMatch(prompt,/Outstanding ·|Observed · npm test · exit 1/);
  assert.equal(f.workflow.state.stage,'complete');
  const doc = f.plans.read(f.workflow.state.project.name);
  assert.deepEqual(doc.plan.pending,[]);
  assert.match(f.fs.readFileSync(doc.file,'utf8'),/- \[x\] Reorganise directories[\s\S]*## Next action\n\nPlan complete/);
  assert.equal(f.calls.length,1);
});

test('a failed bundle still pauses automation despite other successes or compound commands', async () => {
  const f = automated();
  await f.application.run({...f.request,automation:{...f.config,plan:trackerPlan(),runUntilComplete:true}});
  f.codex.entries.at(-1).activities.push(
    {kind:'command',lines:['npm run bundle'],status:'failed',exitCode:1},
    {kind:'command',lines:['npm run bundle || true'],status:'completed',exitCode:0},
    {kind:'command',lines:['npm test'],status:'completed',exitCode:0});
  await finish();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.reviews.length,0);
  assert.doesNotMatch(f.tasks.tasks.at(-1).summary,/bundle · exit 0|true/);
});

function gitFixture(t, plan = trackerPlan()) {
  const f = projectFixture(t);
  const root = f.plans.root();
  const git = (...args) => require('node:child_process').execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  git('init','-q');
  git('config','user.name','Conatus Test');
  git('config','user.email','test@example.invalid');
  git('config','commit.gpgSign','false');
  git('config','core.fileMode','true');
  git('config','core.hooksPath','.git/test-hooks');
  git('commit','--allow-empty','-qm','Initial');
  assert.ok(f.tasks.preview);
  f.codex.cwd = f.tasks.preview.cwd = root;
  const automation = {...f.config,plan,runUntilComplete:true,commitMilestones:true};
  const run = () => f.application.run({...f.request,automation});
  const wait = async () => {
    for (let i=0;i<500;i++) {
      if (['paused','approval','complete'].includes(f.workflow.state?.stage)) return;
      await new Promise(resolve => setTimeout(resolve,20));
    }
    assert.fail('Git workflow timed out at ' + f.workflow.state?.stage);
  };
  return {...f,root,git,run,wait};
}

test('Resume after a pause permits review without restoring automatic Work or Git consent', async t => {
  const plan = trackerPlan();
  const f = gitFixture(t,plan);
  await f.run();
  const {id,task} = f.workflow.state;
  assert.ok(f.workflow.git);
  assert.equal(f.workflow.runUntilComplete,true);
  f.workflow.handle({action:'pause',id});
  await finish();
  assert.equal(f.tasks.visible()[0].state,'completed');
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.workflow.git,undefined);
  assert.equal(f.workflow.runUntilComplete,false);
  assert.equal(f.reviews.length,0);

  f.chat.connection.reply = async () => JSON.stringify({
    decision:'propose',review:'Verified.',instructions:'Show items.',nextTitle:plan.pending[1],
    milestones:[{title:plan.pending[0],...trackerEvidence}],
  });
  f.workflow.handle({action:'resume',id,config:{...f.config,plan,planTask:task}});
  await f.wait();
  assert.equal(f.workflow.state.stage,'approval');
  assert.deepEqual(f.plans.read(f.workflow.state.project.name).plan.pending,plan.pending.slice(1));
  assert.equal(f.calls.length,1);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.git('diff','--cached','--name-only'),'');
});

function workPatch(f, edit) {
  const request = f.codex.server.request;
  f.codex.server.request = async (method,params) => {
    const response = await request(method,params);
    if (method === 'turn/start') {
      const changes = edit(f.calls.length);
      response.turn.items.push({type:'fileChange',id:'patch',status:'completed',changes});
    }
    return response;
  };
}

for (const when of ['Work','Guide review']) {
  for (const tracked of [true,false]) {
    test('unrelated ' + (tracked ? 'tracked' : 'untracked') + ' edits during ' + when + ' stop the commit before staging', async t => {
      const f = gitFixture(t);
      const other = require('node:path').join(f.root,'unrelated.txt');
      if (tracked) {
        f.fs.writeFileSync(other,'original');
        f.git('add','--','unrelated.txt');
        f.git('commit','-qm','Existing file');
      }
      const head = f.git('rev-parse','HEAD');
      workPatch(f,() => {
        f.fs.writeFileSync(f.root + '/schema.txt','done');
        if (when === 'Work') f.fs.writeFileSync(other,'outside the task');
        return [{path:'schema.txt',kind:{type:'add'},diff:'done'}];
      });
      f.chat.connection.reply = async () => {
        if (when === 'Guide review') f.fs.writeFileSync(other,'outside the task');
        return JSON.stringify({...trackerEvidence,decision:'propose',review:'Verified.',instructions:'Show items.'});
      };
      await f.run();
      await f.wait();
      assert.equal(f.workflow.state.stage,'paused');
      assert.match(f.workflow.state.reason,/outside the verified Work patches/);
      assert.equal(f.git('rev-parse','HEAD'),head);
      assert.equal(f.git('diff','--cached','--name-only'),'');
      assert.equal(f.fs.readFileSync(other,'utf8'),'outside the task');
      assert.equal(f.fs.readFileSync(f.root + '/schema.txt','utf8'),'done');
      assert.equal(f.calls.length,1);
      assert.equal(f.workflow.git,undefined);
      assert.equal(f.workflow.runUntilComplete,false);
    });
  }
}

test('changes to an authorised file during Guide review cannot enter the final commit', async t => {
  const f = gitFixture(t,{pending:['Create schema'],notes:''});
  const file = require('node:path').join(f.root,'schema.txt');
  workPatch(f,() => {
    f.fs.writeFileSync(file,'Work version');
    return [{path:file,kind:{type:'add'},diff:'Work version'}];
  });
  f.chat.connection.reply = async () => {
    f.fs.writeFileSync(file,'user version');
    return JSON.stringify({...trackerEvidence,decision:'complete',review:'Verified.',instructions:''});
  };
  await f.run();
  await f.wait();
  assert.match(f.workflow.state.reason,/outside the verified Work patches/);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.git('diff','--cached','--name-only'),'');
  assert.equal(f.fs.readFileSync(file,'utf8'),'user version');
  assert.equal(f.workflow.git,undefined);
});

test('repeating a streamed patch in the terminal turn cannot authorise later edits', async t => {
  const f = gitFixture(t);
  const file = f.root + '/schema.txt';
  const changes = [{path:file,kind:{type:'add'},diff:'created by Work'}];
  workPatch(f,() => {
    f.codex.notify('turn/started',{threadId:'thread',turn:{id:'turn',status:'inProgress'}});
    f.fs.writeFileSync(file,'created by Work');
    f.codex.notify('item/completed',{threadId:'thread',turnId:'turn',
      item:{type:'fileChange',id:'patch',status:'completed',changes}});
    f.fs.appendFileSync(file,' and edited separately');
    return changes;
  });
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Verified.',instructions:'Continue.'});
  await f.run();
  await f.wait();
  assert.match(f.workflow.state.reason,/outside the verified Work patches/);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.git('diff','--cached','--name-only'),'');
  assert.equal(f.fs.readFileSync(file,'utf8'),'created by Work and edited separately');
});

for (const timing of ['before the first patch','between distinct patches','missing patch evidence','authorised patches only']) {
  test('same-file milestone edits · ' + timing, async t => {
    const authorised = timing === 'authorised patches only';
    const f = gitFixture(t,authorised ? {pending:['Update schema'],notes:''} : trackerPlan());
    const file = f.root + '/schema.txt';
    f.fs.writeFileSync(file,'original\nunchanged\n');
    f.git('add','--','schema.txt');
    f.git('commit','-qm','Base schema');
    const head = f.git('rev-parse','HEAD');
    const change = (from,to) => ({path:file,kind:{type:'update',move_path:null},
      diff:'@@ -1,2 +1,2 @@\n-' + from + '\n+' + to + '\n unchanged\n'});
    const edit = (from,to) => f.fs.writeFileSync(file,f.fs.readFileSync(file,'utf8').replace(from,to));
    workPatch(f,() => {
      f.codex.notify('turn/started',{threadId:'thread',turn:{id:'turn',status:'inProgress'}});
      if (timing === 'before the first patch') f.fs.appendFileSync(file,'user edit\n');
      edit('original','first');
      f.codex.notify('item/completed',{threadId:'thread',turnId:'turn',
        item:{type:'fileChange',id:'first',status:'completed',changes:[change('original','first')]}});
      if (timing === 'between distinct patches') f.fs.appendFileSync(file,'user edit\n');
      edit('first','second');
      if (timing === 'missing patch evidence') return [{path:file,kind:{type:'update'}}];
      return [change('first','second')];
    });
    f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',
      ...(authorised ? {decision:'complete',instructions:''} : {decision:'propose',instructions:'Continue.'})});
    await f.run();
    await f.wait();
    assert.equal(f.calls.length,1);
    assert.equal(f.workflow.git,undefined);
    assert.equal(f.workflow.runUntilComplete,false);
    assert.equal(f.workflow.authorised,false);
    if (authorised) {
      assert.equal(f.git('rev-parse','HEAD^'),head);
      assert.equal(f.git('show','HEAD:schema.txt'),'second\nunchanged');
      assert.equal(f.git('status','--porcelain'),'');
    } else {
      assert.equal(f.workflow.state.stage,'paused');
      assert.equal(f.git('rev-parse','HEAD'),head);
      assert.equal(f.git('diff','--cached','--name-only'),'');
      const extra = timing === 'missing patch evidence' ? '' : 'user edit\n';
      assert.equal(f.fs.readFileSync(file,'utf8'),'second\nunchanged\n' + extra);
      assert.match(f.workflow.state.reason,/outside the verified Work patches/);
    }
  });
}

test('verified updates, deletions and moves use literal paths and include the archived plan', async t => {
  const f = gitFixture(t,{pending:['Revise schema'],notes:''});
  for (const name of ['schema.txt','old.txt','remove.txt']) f.fs.writeFileSync(f.root + '/' + name,'old');
  f.git('add','--','schema.txt','old.txt','remove.txt');
  f.git('commit','-qm','Base schema');
  const moved = 'new [1] → name.txt';
  workPatch(f,() => {
    f.fs.writeFileSync(f.root + '/schema.txt','new');
    f.fs.renameSync(f.root + '/old.txt',f.root + '/' + moved);
    f.fs.unlinkSync(f.root + '/remove.txt');
    return [
      {path:'schema.txt',kind:{type:'update'},diff:'@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n'},
      {path:'old.txt',kind:{type:'update',move_path:moved},diff:'\n\nMoved to: ' + moved},
      {path:'remove.txt',kind:{type:'delete'},diff:'old'},
    ];
  });
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'complete',review:'Verified.',instructions:''});
  await f.run();
  await f.wait();
  const w = f.workflow.state;
  assert.equal(w.lastCommit,f.git('rev-parse','--short=8','HEAD'),w.reason);
  assert.deepEqual(f.git('ls-tree','-rz','--name-only','HEAD').split('\0'),
    ['docs/plans/completed/' + w.project.name,moved,'schema.txt','']);
  assert.equal(f.git('show','HEAD:schema.txt'),'new');
  assert.equal(f.git('show','HEAD:' + moved),'old');
  assert.equal(f.git('status','--porcelain'),'');
});

test('a file staged during review stops the milestone commit and stays staged alone', async t => {
  const f = gitFixture(t);
  f.chat.connection.reply = async () => {
    f.fs.writeFileSync(require('node:path').join(f.root,'unrelated.txt'),'outside the task');
    f.git('add','--','unrelated.txt');
    return JSON.stringify({...trackerEvidence,decision:'propose',review:'Verified.',instructions:'Show items.'});
  };
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.match(f.workflow.state.reason,/staged files/);
  assert.equal(f.git('diff','--cached','--name-only'),'unrelated.txt');
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.calls.length,1);
  assert.equal(f.workflow.git,undefined);
});

function trackExecutablePlan(f,plan) {
  const {preparePlan} = require('../src/workflow/project-plans.cjs');
  const prepared = preparePlan(f.plans,{...f.config,plan},undefined);
  assert.ok(prepared);
  f.chat.entries[2].project = prepared.project;
  const path = 'docs/plans/' + prepared.project.name;
  f.fs.chmodSync(f.root + '/' + path,0o755);
  f.git('add','--',path);
  f.git('commit','-qm','Existing executable plan');
}

for (const tracked of [false,true]) {
  for (const archive of [false,true]) {
    test(`rejects executable-bit changes to a ${tracked ? 'tracked' : 'new'} ${archive ? 'archived' : 'active'} plan`, async t => {
      const plan = archive ? {pending:['Create schema'],notes:''} : trackerPlan();
      const f = gitFixture(t,plan);
      if (tracked) trackExecutablePlan(f,plan);
      const head = f.git('rev-parse','HEAD');
      f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',
        ...(archive ? {decision:'complete',instructions:''} : {decision:'propose',instructions:'Show items.'})});
      const mode = tracked ? 0o644 : 0o755;
      let changed = '';
      f.workflow.publish = ({workflow}) => {
        if (workflow?.stage !== 'committing') return;
        changed = f.root + '/docs/plans/' + (archive ? 'completed/' : '') + workflow.project.name;
        f.fs.chmodSync(changed,mode);
      };
      await f.run();
      await f.wait();
      assert.equal(f.git('rev-parse','HEAD'),head);
      assert.equal(f.git('diff','--cached','--name-only'),'');
      assert.equal(f.fs.statSync(changed).mode & 0o777,mode);
      assert.equal(f.plans.read(f.workflow.state.project.name).plan.completed.length,1);
      assert.match(f.workflow.state.reason,/plan mode/i);
      assert.equal(f.calls.length,1);
      assert.equal(f.workflow.git,undefined);
      assert.equal(f.workflow.runUntilComplete,false);
      assert.equal(f.workflow.authorised,false);
    });
  }
}

test('archiving preserves an authorised executable plan mode', async t => {
  const plan = {pending:['Create schema'],notes:''};
  const f = gitFixture(t,plan);
  trackExecutablePlan(f,plan);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',decision:'complete',instructions:''});
  await f.run();
  await f.wait();
  const w = f.workflow.state;
  assert.equal(w.lastCommit,f.git('rev-parse','--short=8','HEAD'),w.reason);
  assert.match(f.git('ls-tree','HEAD','docs/plans/completed/' + w.project.name),/^100755 blob /);
  assert.equal(f.git('status','--porcelain'),'');
});

test('opt-in Git commits include each verified milestone and its plan before the next run', async t => {
  const f = gitFixture(t);
  const path = require('node:path');
  workPatch(f,number => {
    const file = path.join(f.root,number === 1 ? 'schema.txt' : 'list.txt');
    f.fs.writeFileSync(file,'done');
    return [{path:file,kind:{type:'add'},diff:'done'}];
  });
  f.chat.connection.reply = async () => {
    const first = f.calls.length === 1;
    return JSON.stringify({...trackerEvidence,review:'Verified.',
      ...(first ? {decision:'propose',instructions:'Show items.'} : {decision:'complete',instructions:''})});
  };
  await f.run();
  await f.wait();
  const w = f.workflow.state;
  assert.equal(w.stage,'complete',w.reason);
  assert.equal(f.calls.length,2);
  assert.match(f.calls[1].input[0].text,/Conatus will commit/);
  assert.equal(f.git('log','-2','--format=%s'),'Milestone: Show saved items in list\nMilestone: Create schema and test migration');
  const plan = 'docs/plans/' + w.project.name;
  assert.match(f.git('show','HEAD^:' + plan),/- \[ \] Show saved items/);
  assert.match(f.git('show','HEAD:docs/plans/completed/' + w.project.name),/Plan complete/);
  assert.deepEqual(f.git('ls-tree','-r','--name-only','HEAD^').split('\n'),[plan,'schema.txt']);
  assert.deepEqual(f.git('ls-tree','-r','--name-only','HEAD').split('\n'),
    ['docs/plans/completed/' + w.project.name,'list.txt','schema.txt']);
  assert.equal(f.git('status','--porcelain'),'');
  assert.equal(w.lastCommit,f.git('rev-parse','HEAD').slice(0,8));
  assert.equal(f.workflow.git,undefined);
});

test('milestone commits refuse pre-existing edits before creating a plan or starting Work', async t => {
  const f = gitFixture(t);
  f.fs.writeFileSync(require('node:path').join(f.root,'mine.txt'),'private');
  await assert.rejects(f.run(),/Commit or stash/);
  assert.equal(f.calls.length,0);
  assert.deepEqual(f.plans.list(),[]);
  assert.equal(f.git('status','--porcelain'),'?? mine.txt');
});

test('a rejected Git commit preserves the verified plan and stops the next milestone', async t => {
  const f = gitFixture(t);
  const hooks = require('node:path').join(f.root,'.git','test-hooks');
  f.fs.mkdirSync(hooks);
  f.fs.writeFileSync(hooks + '/pre-commit','#!/bin/sh\nexit 1\n',{mode:0o755});
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',decision:'propose',instructions:'Continue.'});
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.match(f.workflow.state.reason,/Git commit failed/);
  assert.equal(f.calls.length,1);
  assert.equal(f.plans.read(f.workflow.state.project.name).plan.completed.length,1);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.workflow.git,undefined);
});

test('a pre-commit hook cannot add an unrelated file to the verified tree', async t => {
  const f = gitFixture(t);
  const hooks = require('node:path').join(f.root,'.git','test-hooks');
  f.fs.mkdirSync(hooks);
  f.fs.writeFileSync(hooks + '/pre-commit','#!/bin/sh\necho unrelated > extra.txt\ngit add -- extra.txt\n',{mode:0o755});
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',decision:'propose',instructions:'Continue.'});
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.fs.readFileSync(f.root + '/extra.txt','utf8'),'unrelated\n');
  assert.doesNotMatch(f.git('diff','--cached','--name-only'),/extra\.txt/);
  assert.equal(f.calls.length,1);
  assert.equal(f.workflow.git,undefined);
});

test('a Git filter cannot substitute different contents for an authorised patch', async t => {
  const f = gitFixture(t);
  f.fs.writeFileSync(f.root + '/.gitattributes','schema.txt filter=upper\n');
  f.git('config','filter.upper.clean','tr a-z A-Z');
  f.git('add','--','.gitattributes');
  f.git('commit','-qm','Configure filter');
  const head = f.git('rev-parse','HEAD');
  workPatch(f,() => {
    f.fs.writeFileSync(f.root + '/schema.txt','work');
    return [{path:'schema.txt',kind:{type:'add'},diff:'work'}];
  });
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',decision:'propose',instructions:'Continue.'});
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.git('rev-parse','HEAD'),head);
  assert.equal(f.git('show',':schema.txt'),'WORK');
  assert.equal(f.fs.readFileSync(f.root + '/schema.txt','utf8'),'work');
  assert.equal(f.calls.length,1);
  assert.equal(f.workflow.git,undefined);
});

test('changing branch during Work stops milestone commits before staging', async t => {
  const f = gitFixture(t);
  f.chat.connection.reply = async () => {
    f.git('switch','-q','-c','different');
    return JSON.stringify({...trackerEvidence,review:'Verified.',decision:'propose',instructions:'Continue.'});
  };
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.match(f.workflow.state.reason,/branch or HEAD changed/);
  assert.equal(f.git('diff','--cached','--name-only'),'');
  assert.equal(f.calls.length,1);
});

test('blocked reviews leave the plan uncommitted and revoke Git permission', async t => {
  const f = gitFixture(t);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,milestoneMet:false,
    review:'Need input.',decision:'blocked',instructions:''});
  await f.run();
  await f.wait();
  assert.equal(f.workflow.state.stage,'paused');
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.git('diff','--cached','--name-only'),'');
  assert.equal(f.workflow.git,undefined);
});

test('Open plan reconnects a renamed and retitled plan only after confirmation and stays paused', async t => {
  const f = projectFixture(t);
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,decision:'propose',review:'Ready',instructions:'Show items'});
  await f.application.run({...f.request,automation:{...f.config,planTitle:'Old',plan:trackerPlan()}});
  await finish();
  const old = f.plans.read('old.md');
  const file = require('node:path').join(f.plans.directory(),'renamed.md');
  f.fs.renameSync(old.file,file);
  f.fs.writeFileSync(file,f.fs.readFileSync(file,'utf8').replace('# Old','# New').replace(old.goal,'Updated goal'));
  const warnings = [];
  const restore = () => createWorkflow({storage:f.tasks.storage,handover:f.service,history:f.tasks.history,plans:f.plans,
    checker:()=>null,publish:()=>{},warn:message=>warnings.push(message)});
  const workflow = restore();
  const {task,chat,codex} = workflow.state;
  assert.equal(workflow.state.unavailable,true);
  assert.match(warnings.pop(),/old.md/);
  const calls = f.calls.length;
  let confirm = action => undefined;
  const handlers = require('../src/messages/conversation-handlers.cjs').createConversationHandlers({
    sessions:f,workflow,plans:f.plans,handover:f.service,isCurrent:()=>true,
    connection:f.chat.connection,chatStore:f.stores.chat,codexStore:f.stores.codex,tasks:f.tasks,
    assessment:null,post:null,publish:null,workflowChanged:null,signInCodex:null,cancelAssessment:null,
    workspaceState:f.tasks.storage,accessKey:null,openFile:null,
    vscode:{Uri:{file:x=>x},workspace:{openTextDocument:x=>x},window:{
      showQuickPick:choices=>{assert.deepEqual(choices,['renamed.md']);return choices[0];},
      showTextDocument:x=>assert.equal(x,file),
      showInformationMessage:(_,options,action)=>{assert.equal(action,'Reconnect plan');return confirm(action);},
      showWarningMessage:message=>warnings.push(message),
    }},
  });
  const open = () => handlers.workflow({action:'openPlan'});
  await open();
  assert.equal(workflow.state.project.name,'old.md');
  confirm = action => { f.fs.appendFileSync(file,'\nUpdated evidence\n'); return action; };
  await open();
  assert.match(warnings.pop(),/changed/);
  assert.equal(workflow.state.project.name,'old.md');
  confirm = action => action;
  await open();
  assert.deepEqual(warnings,[]);
  for (const restored of [workflow,restore()]) {
    const w = restored.state;
    assert.deepEqual([w.task,w.chat,w.codex],[task,chat,codex]);
    assert.equal(w.project.name,'renamed.md');
    assert.equal(w.goal,'Updated goal');
    assert.deepEqual(w.plan,old.plan);
    assert.equal(w.stage,'paused');
    assert.equal(w.unavailable,false);
    assert.ok(!restored.authorised && !restored.git && !restored.runUntilComplete);
  }
  assert.equal(f.calls.length,calls);
});

test('opted-in continuation uses the checklist and retains the first Work effort as fallback', async t=>{
  const f = projectFixture(t);
  const {Metrics} = require('../src/usage/metrics.cjs');
  const metrics = new Metrics(f.tasks.storage,()=>{},assert.fail);
  f.codex.metrics = metrics;
  f.codex.model.efforts.push('medium','high');
  const plan = {notes:'',pending:['Edit label','Fix intermittent race','Check spelling in README','Unspecified']};
  f.chat.connection.reply = async () => JSON.stringify({...trackerEvidence,review:'Verified.',
    ...(f.calls.length === 4 ? {decision:'complete',instructions:''} : {decision:'propose',instructions:'Always use high.'})});
  await f.application.run({...f.request,effort:'medium',automation:{...f.config,plan,adaptiveWork:true,runUntilComplete:true}});
  await finish();
  assert.deepEqual(f.tasks.tasks.map(r=>r.effort),['medium','high','low','medium']);
  assert.deepEqual(metrics.rows.filter(row=>row.kind === 'codex').map(row=>[row.step,row.recommendation,row.applied]),
    [[1,undefined,false],[2,'high',true],[3,'low',true],[4,undefined,false]]);
  assert.equal(f.workflow.workFallback,undefined);
  assert.equal(f.workflow.state.stage,'complete');
});
