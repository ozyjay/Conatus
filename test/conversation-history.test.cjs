const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChatSession } = require('../src/conversations/chat-session.cjs');
const { CodexSession } = require('../src/codex/codex-session.cjs');
const { ConversationStore } = require('../src/conversations/conversation-store.cjs');
const { ConversationStream } = require('../src/conversations/conversation-stream.cjs');
const { Handover } = require('../src/handover/handover.cjs');
const { TaskCoordinator } = require('../src/workflow/tasks.cjs');
const { createConversationHandlers } = require('../src/messages/conversation-handlers.cjs');
const { createAssessments } = require('../src/assessment/assessment-host.cjs');

function fixture(values = new Map()) {
  const storage = {get:key => values.get(key), async update(key, value) { values.set(key, structuredClone(value)); }};
  const stores = {
    chat:new ConversationStore(storage, 'chat', assert.fail),
    codex:new ConversationStore(storage, 'codex', assert.fail),
  };
  const model = {id:'model', efforts:['low']};
  const guideInputs = [];
  const workInputs = [];
  const resumed = [];
  const guide = new ChatSession({
    chatModel:model,
    async reply(_model, history) {
      guideInputs.push(history);
      return 'Guide answer';
    },
  }, () => {}, record => stores.chat.save(record), undefined, undefined, {
    conversationRows:() => stream.rows('chat'),
    nextConversationTurn:() => stream.nextTurn(),
  });
  const work = new CodexSession({
    canUseWorkspace:() => true,
    onChange:() => {},
    onSave:record => stores.codex.save(record),
    conversationContext:() => stream.workContext(),
    nextConversationTurn:() => stream.nextTurn(),
  });
  work.cwd = process.cwd();
  work.model = model;
  work.server = {async request(method, params) {
    if (method === 'thread/start') return {thread:{id:'work-thread'}};
    if (method === 'thread/resume') {
      resumed.push(params.threadId);
      return {thread:{id:params.threadId}};
    }
    workInputs.push(params.input[0].text);
    return {turn:{id:'work-turn', status:'completed', items:[{type:'agentMessage',id:'answer',text:'Work answer'}]}};
  }};
  const sessions = {chat:guide, codex:work};
  const handover = new Handover(storage, stores, sessions, assert.fail);
  const stream = new ConversationStream(stores, sessions, handover);
  stream.restore(false);
  return {stream, stores, guide, work, guideInputs, workInputs, resumed, values, handover, sessions, storage};
}

async function send(session, draft) {
  assert.equal(session.send(draft, 'low'), true);
  await new Promise(setImmediate);
  assert.equal(session.entries.at(-1).status, 'completed');
}

test('either route can follow up, and reopening resumes the same native Work thread', async () => {
  const f = fixture();
  await send(f.guide, 'Design a queue');
  await send(f.work, 'Implement it');
  assert.match(f.workInputs[0], /Design a queue/);
  assert.match(f.workInputs[0], /Guide answer/);
  await send(f.work, 'Run the tests');
  assert.equal(f.workInputs[1], 'Run the tests');
  await send(f.guide, 'What changed?');
  assert.deepEqual(f.guideInputs.at(-1).map(message => message.content),
    ['Design a queue','Guide answer','Implement it','Work answer','Run the tests','Work answer','What changed?']);

  const [saved] = f.stream.groups(false);
  assert.equal(saved.label, 'Design a queue');
  assert.equal(f.stream.open(), true);
  assert.deepEqual(f.stream.rows('chat'), []);
  assert.deepEqual(f.stream.rows('codex'), []);
  await Promise.all(Object.values(f.stores).map(store => store.flush()));

  const reopened = fixture(f.values);
  assert.deepEqual(reopened.stream.rows('chat'), []);
  assert.equal(reopened.stream.open(reopened.stream.groups(false)[0]), true);
  await send(reopened.work, 'Check the docs too');
  assert.deepEqual(reopened.resumed, ['work-thread']);
  assert.match(reopened.workInputs[0], /What changed/);
  assert.doesNotMatch(reopened.workInputs[0], /Design a queue/);
});

test('changing the Work model and checker keeps the same completed conversation context', async () => {
  const f = fixture();
  await send(f.guide, 'Design a queue');
  await send(f.work, 'Implement it');
  const inputs = [];
  async function record(input) {
    inputs.push({history:input.history,targetModel:input.targetModel});
    return {outcome:'no-suggestion',contextTurns:input.history.length};
  }
  let checker;
  const host = createAssessments({
    webview:{postMessage(){}}, log:{info(){},warn:assert.fail}, metrics:{record(){}},
    chat:f.guide, session:f.work, conversation:f.stream, handover:f.handover,
    tasks:{valid:() => false}, codexStore:f.stores.codex, assessment:{assess:record}, getChecker:() => checker,
  });
  const draft = 'Proceed!';
  await host.assess({requestId:1, mode:'codex', draft, trigger:'manual'});
  f.work.model = {id:'other-model',efforts:['low']};
  checker = {provider:'ollama',model:'local-checker',assess:record};
  await host.assess({requestId:2, mode:'codex', draft, trigger:'automatic', localProvider:checker.provider, localModel:checker.model});
  const history = [
    {user:'Design a queue',assistant:'Guide answer'},
    {user:'Implement it',assistant:'Work answer'},
  ];
  assert.deepEqual(inputs,[{history,targetModel:'model'},{history,targetModel:'other-model'}]);
});

test('a new Work thread remains in the original timeline and Guide only receives permitted results', async () => {
  const f = fixture();
  await send(f.guide, 'Review the design');
  const streamId = f.stores.chat.activeId;
  const olderWork = [
    {id:'direct', startedAt:f.stream.nextTurn(), draft:'Direct question', reply:'Direct answer', status:'completed'},
    {id:'private', startedAt:f.stream.nextTurn(), draft:'Private task', reply:'Private result', status:'completed', taskId:'private-task'},
    {id:'shared', startedAt:f.stream.nextTurn(), draft:'Shared task', reply:'Raw result', status:'completed', taskId:'shared-task'},
  ];
  f.stores.codex.save({entries:olderWork, streamId, threadId:'previous-thread'});
  f.stores.codex.startNew('next-work-record');
  f.work.restoreConversation();
  f.stores.codex.save({streamId, threadId:'next-thread', entries:[
    {id:'next', startedAt:f.stream.nextTurn(), draft:'Direct follow-up', reply:'Second direct answer', status:'completed'},
  ]});
  f.work.restoreConversation(f.stores.codex.current());
  f.guide.tasks = () => [
    {id:'private-task', index:0, share:false, summary:'Private summary'},
    {id:'shared-task', index:0, share:true, summary:'Approved summary'},
  ];
  await send(f.guide, 'Summarise');
  assert.deepEqual(f.stream.rows('chat').map(({entry}) => entry.draft),
    ['Review the design','Direct question','Private task','Shared task','Direct follow-up','Summarise']);
  const history = f.guideInputs.at(-1).map(message => message.content).join('\n');
  assert.match(history, /Direct answer[\s\S]*Approved summary[\s\S]*Second direct answer/);
  assert.doesNotMatch(history, /Private|Raw result|Shared task/);
});

test('a busy route prevents the whole conversation from changing', () => {
  const f = fixture();
  const id = f.stores.chat.activeId;
  for (const session of [f.guide, f.work]) {
    session.active = /** @type {any} */ ({});
    assert.equal(f.stream.open(), false);
    assert.equal(f.stores.chat.activeId, id);
    assert.equal(f.stores.codex.activeId, id);
    session.active = undefined;
  }
});

test('history deletion requires confirmation and removes the entire conversation across reloads', async () => {
  const f = fixture();
  await send(f.guide, 'Keep this conversation');
  const keep = f.stream.id('chat');
  f.stream.open();
  await send(f.guide, 'Delete this conversation');
  await send(f.work, 'Work to delete');
  const id = f.stream.id('chat');
  f.stores.codex.startNew('another-work-record');
  f.stores.codex.save({streamId:id, threadId:'another-thread', entries:[
    {draft:'Another Work thread to delete', status:'completed'},
  ]});
  f.work.restoreConversation(f.stores.codex.current());
  f.handover.write([{id:'delete-link', chat:id, codex:'another-work-record'}]);
  const tasks = new TaskCoordinator(f.storage, f.handover, assert.fail);
  tasks.tasks = [{id:'delete-task', chat:id, codex:'another-work-record', state:'completed'}];
  await tasks.save();

  let confirmDelete = false;
  let confirmed = 0;
  let onTrash, onHide;
  const picker = {
    items: /** @type {{id:string}[]} */ ([]),
    onDidAccept() {},
    onDidTriggerItemButton(callback) { onTrash = callback; },
    onDidHide(callback) { onHide = callback; },
    show() { onTrash({item:this.items.find(item => item.id === id)}); },
    hide() { onHide(); },
    dispose() {},
  };
  const handlers = createConversationHandlers({
    sessions:f.sessions, connection:{}, conversation:f.stream, handover:f.handover, tasks,
    isCurrent:() => true, cancelAssessment:() => { confirmed++; },
    vscode:{
      ThemeIcon:class {},
      window:{createQuickPick:() => picker, showErrorMessage:assert.fail,
        showWarningMessage:async () => confirmDelete ? 'Delete conversation' : undefined},
    },
    assessment:undefined, post:assert.fail, publish:assert.fail, signInCodex:assert.fail,
    workspaceState:f.storage, accessKey:assert.fail, openFile:assert.fail,
  });
  await handlers.conversationHistory();
  assert.equal(f.stream.id('chat'), id);
  assert.equal(f.stream.groups(false).length, 2);
  confirmDelete = true;
  await handlers.conversationHistory();
  assert.equal(confirmed, 1);
  assert.notEqual(f.stream.id('chat'), id);
  assert.deepEqual(f.stream.rows('chat'), []);
  assert.deepEqual(f.values.get('conversations.codex').records, []);
  assert.deepEqual(f.values.get('conversationLinks'), []);
  assert.deepEqual(f.values.get('codex.taskJournal'), []);
  const reopened = fixture(f.values);
  assert.deepEqual(reopened.stream.groups(false).map(group => group.id), [keep]);
  assert.ok(reopened.stream.open(reopened.stream.groups(false)[0]));
  assert.equal(reopened.guide.entries[0].draft, 'Keep this conversation');
});

test('copy and delete address one turn in Guide or an earlier Work thread', async () => {
  const f = fixture();
  await send(f.guide, 'Keep this prompt');
  await send(f.guide, 'Remove this prompt');
  const streamId = f.stream.id('chat');
  const guideTurn = {mode:'chat', streamId, turnId:f.guide.entries.at(-1).id};
  const workTurn = {mode:'codex', streamId, turnId:streamId + '/0'};
  f.stores.codex.save({streamId, threadId:'earlier-thread', entries:[
    {draft:'Earlier Work', reply:'**Work reply**', status:'completed', taskId:'work-task'},
    {draft:'Keep earlier Work', status:'failed'},
  ]});
  f.stores.codex.startNew('later-record');
  f.stores.codex.save({streamId, threadId:'later-thread', entries:[
    {id:'later', draft:'Later Work', status:'failed'},
  ]});
  f.work.restoreConversation(f.stores.codex.current());
  f.handover.write([{id:'link', chat:streamId, codex:'later-record', chatPosition:2, codexPosition:0}]);
  const tasks = new TaskCoordinator(f.storage, f.handover, assert.fail);
  tasks.tasks = [{id:'work-task', chat:streamId, codex:streamId, state:'completed', index:0}];

  const copied = [];
  let confirm = false;
  const handlers = createConversationHandlers({
    sessions:f.sessions, connection:{}, conversation:f.stream, handover:f.handover, tasks,
    isCurrent:() => true, cancelAssessment:() => {},
    vscode:{
      env:{clipboard:{writeText:async value => { copied.push(value); }}},
      window:{setStatusBarMessage() {}, showErrorMessage:assert.fail,
        showWarningMessage:async () => confirm ? 'Delete prompt' : undefined},
    },
    assessment:undefined, post:assert.fail, publish:assert.fail, signInCodex:assert.fail,
    workspaceState:f.storage, accessKey:assert.fail, openFile:assert.fail,
  });

  await handlers.copyTurn({...guideTurn, part:'prompt'});
  await handlers.copyTurn({...workTurn, part:'response'});
  assert.deepEqual(copied, ['Remove this prompt', '**Work reply**']);
  await handlers.deleteTurn(guideTurn);
  assert.equal(f.guide.entries.length, 2);

  confirm = true;
  await handlers.deleteTurn({...guideTurn, streamId:'stale'});
  assert.equal(f.guide.entries.length, 2);
  await handlers.deleteTurn(guideTurn);
  await handlers.deleteTurn(workTurn);
  assert.deepEqual(f.guide.entries.map(entry => entry.draft), ['Keep this prompt']);
  assert.equal(f.handover.link('chat').chatPosition, 1);
  assert.equal(f.work.threadId, 'later-thread');
  assert.deepEqual(tasks.tasks, []);
  assert.equal(f.stream.findTurn('codex', streamId, streamId + '/1').entry.draft, 'Keep earlier Work');

  const reopened = fixture(f.values);
  assert.deepEqual(reopened.stream.rows('chat').map(({entry}) => entry.draft).sort(),
    ['Keep earlier Work', 'Keep this prompt', 'Later Work']);
  assert.equal(reopened.work.threadId, 'later-thread');
  await send(reopened.guide, 'Follow up');
  assert.doesNotMatch(JSON.stringify(reopened.guideInputs.at(-1)), /Remove this prompt|Work reply/);
});
