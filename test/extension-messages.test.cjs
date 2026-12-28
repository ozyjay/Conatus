const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createConversationHandlers } = require('../src/messages/conversation-handlers.cjs');
const {qwenProfiles, workProfile} = require('../src/providers/local-routing.cjs');
const { createProviderHandlers, localCheckerPreference, restoreLocalChecker, localCheckerKey } = require('../src/messages/provider-handlers.cjs');
const { createMessageHandler } = require('../src/messages/extension-messages.cjs');
const { createAssessments } = require('../src/assessment/assessment-host.cjs');

function storage() {
  const values = new Map();
  return {
    keys: () => [...values.keys()],
    get: key => values.get(key),
    async update(key, value) { values.set(key, value); },
  };
}

function fixture(overrides = {}) {
  const posted = [], cancelled = [], sent = [];
  const post = message => posted.push(message);
  const cancelAssessment = reason => cancelled.push(reason);
  const deps = {
    post, cancelAssessment, globalState: storage(), workspaceState: storage(), saveLocalChecker: assert.fail,
    providers: {}, connection: { chatModel: { id: 'guide' } },
    sessions: {
      chat: { send(draft, effort) { sent.push(['chat', draft, effort]); return true; } },
      codex: { model: { id: 'work' }, send(draft, effort) { sent.push(['codex', draft, effort]); return false; } },
    },
    assessment: {}, checks: { cancelAssessment }, log: { warn: assert.fail },
    publish: () => post('work state'), publishAssessment: () => post('assessment state'),
    chatStore: {}, codexStore: {}, conversation: undefined, handover: {}, workflow: {}, tasks: {}, plans: {},
    workflowChanged: assert.fail, signInCodex: assert.fail, accessKey: assert.fail, openFile: assert.fail,
    vscode: {}, window: {showInformationMessage:async () => undefined}, progressLocation: 15, apple: {}, isCurrent: () => true, isSigningOut: () => false,
    connectChatGPT: assert.fail, manageUsage: assert.fail, listLocalModels: assert.fail,
    localChatModel: assert.fail, qwenProfiles, workProfile, assessWithOllama: assert.fail,
    checkModeWithOllama: assert.fail, metrics: {}, setShowingMetrics: assert.fail,
    ...overrides,
  };
  const receive = createMessageHandler({
    ...deps, conversations: createConversationHandlers(deps), providers: createProviderHandlers(deps),
  });
  return { receive, posted, cancelled, sent, ...deps };
}

test('sidebar state requests publish snapshots without signalling a workflow change', async () => {
  const f = fixture({
    sessions:{chat:{snapshot:() => ({type:'chatState'})},codex:{}},
    handover:{async handle(message) { assert.equal(message.action,'sync'); }},
  });
  for (let i = 0; i < 2; i++) {
    await f.receive({type:'handover',action:'sync'});
    f.receive({type:'assessmentSync'});
    f.receive({type:'codexSync'});
    f.receive({type:'chatSync'});
    assert.deepEqual(f.posted.splice(0),['assessment state','work state',{type:'chatState'}]);
  }
});

test('the sidebar accepts saved task actions and ignores retired dispatch messages', () => {
  const actions = [];
  const { receive } = fixture({ tasks:{handle:message => actions.push(message.action)} });
  for (const action of ['review','prepare','run','refresh','finish']) receive({type:'task',action,id:'saved-task'});
  assert.deepEqual(actions,['refresh','finish']);
});

test('only known messages dispatch and valid Guide and Work requests receive matching decisions', () => {
  const { receive, posted, sent } = fixture();
  const message = { type: 'chatSend', requestId: 1, modelId: 'guide', draft: '  Review  ', effort: 'low' };
  for (const invalid of [null, 1, {}, { type: 'constructor' }, { type: 'toString' },
    { type: ['chatSend'] }, { ...message, draft: ' ' }, { ...message, requestId: '1' }]) {
    assert.equal(receive(invalid), undefined);
  }
  receive(message);
  receive({ ...message, type: 'codexSend', requestId: 2, modelId: 'work', effort: 'high' });
  receive({ ...message, requestId: 3, modelId: 'stale' });
  assert.deepEqual(sent, [['chat', '  Review  ', 'low'], ['codex', '  Review  ', 'high']]);
  assert.deepEqual(posted, [
    { type: 'submission', requestId: 1, accepted: true },
    { type: 'submission', requestId: 2, accepted: false },
    { type: 'submission', requestId: 3, accepted: false },
  ]);
});

test('composer sync exposes only validated composer updates and keeps response length live', async () => {
  const { receive, globalState, assessment, posted } = fixture();
  await globalState.update('chat.model', 'private');
  for (const [key, value] of [['responseLength', 'detailed'], ['codex.task', 'high'], ['localTrigger', 'manual'],
    ['checkOnEnter', false], ['checkOnEnter', 'true'], ['responseLength', 'invalid'], ['chat.model', 'bad'],
    ['codex.', 'low'], ['localTrigger', 'always']]) {
    await receive({ type: 'composerPreference', key, value });
  }
  receive({ type: 'composerSync' });
  assert.equal(assessment.responseLength, 'detailed');
  assert.equal(globalState.get('chat.model'), 'private');
  assert.deepEqual(posted, [{ type: 'composerPreferences', preferences: {
    responseLength: 'detailed', 'codex.task': 'high', localTrigger: 'manual', checkOnEnter: false,
  } }]);
});

test('model preferences persist separately and declined selections republish state', () => {
  const { receive, globalState, cancelled, posted } = fixture({
    sessions: { chat: {}, codex: { selectModel: id => id === 'work' } },
    assessment: { selectChatModel: id => id === 'reply' || id === '', selectAssessmentModel: id => id === 'checker' },
  });
  receive({ type: 'chatModel', id: 'reply' });
  receive({ type: 'codexModel', id: 'work' });
  receive({ type: 'assessmentModel', id: 'checker' });
  receive({ type: 'chatModel', id: 'missing' });
  receive({ type: 'codexModel', id: 1 });
  receive({ type: 'assessmentModel', id: 'missing' });
  assert.equal(globalState.get('chat.model'), 'reply');
  assert.equal(globalState.get('codex.model'), 'work');
  assert.equal(globalState.get('effortCheck.model'), 'checker');
  assert.deepEqual(cancelled, ['reply model changed', 'checking model changed']);
  assert.deepEqual(posted, [{ type: 'chatModelSelected' }, 'assessment state', { type: 'chatModelSelected' }, 'work state']);
  receive({ type: 'chatModel', id: '' });
  assert.equal(globalState.get('chat.model'), '');
  assert.equal(globalState.get('effortCheck.model'), 'checker');
});

test('Guide access persists only accepted changes and file references must match the saved entry', async () => {
  const opened = [];
  const chat = {
    entries: [{ references: [{ file: 'a.txt', line: 4 }] }], workspace: () => '/project',
    setAccess: message => message.accept, access: { files: true }, chosenRoot: '/project', onChange() {},
  };
  const { receive, workspaceState, cancelled } = fixture({
    sessions: { chat }, accessKey: () => 'chat.permissions', openFile: (...args) => opened.push(args),
  });
  await receive({ type: 'chatAccess', accept: false });
  assert.deepEqual(workspaceState.keys(), []);
  await receive({ type: 'chatAccess', accept: true });
  assert.deepEqual(workspaceState.get('chat.permissions'), { files: true, root: '/project' });
  assert.deepEqual(cancelled, ['access changed']);
  for (const line of [5, 4]) receive({ type: 'openReference', index: 0, file: 'a.txt', line });
  assert.deepEqual(opened, [['a.txt', 4]]);
});

test('request cancellation and disabling Effort Check abort real pending checks without accepting late replies', async () => {
  const posted = [], pending = [];
  const assessment = {
    assess: (_, signal) => new Promise(resolve => pending.push({ signal, resolve })),
    disable() {},
  };
  const checks = createAssessments({
    session: {}, tasks: {}, codexStore: {}, assessment, webview: { postMessage: m => posted.push(m) }, getChecker: () => undefined,
    chat: { entries: [] }, handover: { attachment: () => undefined }, log: { info() {}, warn: assert.fail }, metrics: { record: assert.fail },
  });
  const { receive } = fixture({ assessment, checks });
  for (const requestId of [1, 2]) {
    const done = receive({ type: 'assessmentRequest', requestId, mode: 'chat', draft: 'Explain this' });
    const check = pending.at(-1);
    receive({ type: 'assessmentCancel', requestId: 9 });
    assert.equal(check.signal.aborted, false);
    receive(requestId === 1 ? { type: 'assessmentCancel', requestId } : { type: 'assessmentDisable' });
    assert.equal(check.signal.aborted, true);
    check.resolve({ outcome: 'no-suggestion' });
    await done;
  }
  assert.deepEqual(posted.map(m => [m.requestId, m.cancelled]), [[1, true], [2, true]]);
});

test('a stale picker cannot change the checker and local mode requires a local checker', async () => {
  let current = true;
  const requests = [], saved = [];
  const { receive, cancelled, providers } = fixture({
    providers: { local: { tag: 'local' } }, isCurrent: () => current,
    window: { showQuickPick: async () => 'tiny', showWarningMessage: assert.fail },
    listLocalModels: async () => ['tiny'],
    saveLocalChecker: async choice => { saved.push(choice); },
    checks: { assess: m => requests.push(m.requestId), cancelAssessment: reason => cancelled.push(reason) },
  });
  const pending = receive({ type: 'chooseOllama' });
  current = false;
  await pending;
  assert.equal(providers.checker, undefined);
  receive({ type: 'assessmentRequest', requestId: 1 });
  current = true;
  await receive({ type: 'chooseOllama' });
  receive({ type: 'assessmentRequest', requestId: 2 });
  await receive({ type: 'assessmentDisable' });
  receive({ type: 'assessmentRequest', requestId: 3 });
  assert.deepEqual(requests, [2]);
  assert.deepEqual(saved, [{provider:'ollama',model:'tiny'}, {provider:'rules'}]);
  assert.deepEqual(cancelled, ['Ollama model changed', 'assessment disabled']);
});

test('selecting automatic Qwen4 saves the Guide profile and connects Work with the code profile', async () => {
  const models = Object.values(qwenProfiles);
  let opened = 0;
  const f = fixture({
    sessions:{
      chat:{resetAccess() {}},
      codex:{connect() {}},
    },
    listLocalModels:async () => models,
    localChatModel:async tag => ({tag, id:'ollama/' + tag, efforts:[]}),
    window:{showQuickPick:async choices => {
      assert.deepEqual(choices.slice(1),models);
      return choices[0];
    }, showWarningMessage:assert.fail},
    assessment:{disable() {}},
    conversation:{open() { opened++; }},
  });
  await f.receive({type:'chooseProvider',ollama:true});
  assert.equal(opened,1);
  assert.equal(f.sessions.codex.ollama,qwenProfiles.code);
  assert.deepEqual(f.workspaceState.get('ollama.workspaceModel'), {
    tag:qwenProfiles.guide, id:'ollama/' + qwenProfiles.guide, efforts:[], automatic:true,
  });
});

test('local Effort Check selection follows the profile across extension storage keys', async () => {
  const settings = storage();
  const createPreference = globalState => localCheckerPreference({
    globalState, read:() => settings.get(localCheckerKey), write:value => settings.update(localCheckerKey, value), warn:assert.fail,
  });
  const previous = storage();
  const apple = {supported:true, model:'Apple Foundation Models'};
  await previous.update(localCheckerKey, {provider:'apple'});
  const selected = createPreference(previous);
  assert.equal(restoreLocalChecker(selected.restore(),apple,assert.fail)?.provider,'apple');
  await Promise.resolve();
  assert.equal(previous.get(localCheckerKey),undefined);

  const reinstalled = createPreference(storage());
  assert.deepEqual(reinstalled.restore(),{provider:'apple'});
  const {receive,posted} = fixture({
    window:{showQuickPick:async () => 'local-checker',showWarningMessage:assert.fail},
    listLocalModels:async () => ['local-checker'],
    saveLocalChecker: reinstalled.save,
  });
  await receive({type:'chooseOllama'});
  const saved = selected.restore();
  assert.deepEqual(saved,{provider:'ollama',model:'local-checker'});
  const inputs = {draft:'Explain the result'};
  const signal = new AbortController().signal;
  const checker = restoreLocalChecker(saved,{},(model,input,abortSignal) => {
    assert.equal(model,'local-checker');
    assert.equal(input,inputs);
    assert.equal(abortSignal,signal);
    return 'checked';
  });
  assert.ok(checker);
  assert.equal(checker.assess(inputs,signal),'checked');
  assert.equal(restoreLocalChecker({provider:'apple'},{supported:false},assert.fail),undefined);
  await receive({type:'assessmentDisable'});
  assert.deepEqual(selected.restore(),{provider:'rules'});
  assert.equal(restoreLocalChecker(selected.restore(),apple,assert.fail),undefined);
  assert.deepEqual(posted,['assessment state','assessment state']);
});

test('checker comparison evaluates samples independently and saves only the chosen result', async () => {
  const models = [{id:'a',name:'A'}, {id:'b',name:'B'}];
  const changes = [], calls = [];
  const assessment = {
    models, model:models[0], assessmentEnabled:true,
    selectAssessmentModel(id) { changes.push(id); return true; },
    async checkSample(model, input) {
      assert.deepEqual(changes, []);
      assert.deepEqual(input.history, []);
      assert.equal(input.handover, undefined);
      calls.push(model.id);
      if (model.id === 'a') return {outcome:'no-suggestion'};
      if (/^(Improve|Make)/.test(input.draft)) return {outcome:'clarification'};
      return {outcome:'recommendation', advice:{effort:'low'}};
    },
  };
  const window = {
    showQuickPick(items, options) {
      if (options.canPickMany) return items;
      assert.equal(items[0].label,'Keep current setting');
      assert.equal(items[1].id,'b');
      return items[1];
    },
    showInformationMessage(_message, options, action) {
      assert.equal(options.modal,true);
      assert.equal(action,'Run 16 checks');
      return action;
    },
    withProgress(_options, task) {
      return task({report(){}},{onCancellationRequested(){return {dispose(){}};}});
    },
    showWarningMessage:assert.fail,
  };
  const f = fixture({assessment,window});
  await f.receive({type:'compareCheckers'});
  assert.equal(calls.length,16);
  assert.deepEqual(calls.slice(0,4),['a','b','b','a']);
  assert.deepEqual(changes,['b']);
  assert.equal(f.globalState.get('effortCheck.model'),'b');
  assert.equal(f.cancelled.length,1);
  assert.deepEqual(f.sent,[]);
});

test('cancelled comparison stops during the first sample and preserves selection', async () => {
  let cancel = () => {};
  let count = 0;
  const assessment = {
    assessmentEnabled:true, models:[{id:'a'}, {id:'b'}], selectAssessmentModel:assert.fail,
    async checkSample(_model,_input,signal) {
      count++;
      cancel();
      signal.throwIfAborted();
    },
  };
  const f = fixture({assessment,window:{
    showQuickPick:items => items, showInformationMessage:(_message,_options,action) => action,
    withProgress:(_options,task) => task({report(){}},{onCancellationRequested(fn){cancel=fn;return {dispose(){}};}}),
    showWarningMessage:assert.fail,
  }});
  await f.receive({type:'compareCheckers'});
  assert.equal(count,1);
  assert.deepEqual(f.cancelled,[]);
});

test('first launch and enabling ChatGPT checks leave comparison to the user', async () => {
  const assessment = {assessmentEnabled:false, models:[]};
  const f = fixture({assessment, window:{
    showInformationMessage:assert.fail,
    showQuickPick:assert.fail,
    showWarningMessage:assert.fail,
  }, connectChatGPT(enable) {
    assert.equal(enable,true);
    assessment.assessmentEnabled = true;
    Object.assign(assessment,{models:[{id:'a'}, {id:'b'}]});
  }});
  await f.receive({type:'assessmentSync'});
  assert.equal(assessment.assessmentEnabled,false);
  await f.receive({type:'assessmentEnable'});
  assert.equal(assessment.assessmentEnabled,true);
  assert.equal(f.globalState.get('effortCheck.model'),undefined);
  assert.deepEqual(f.sent,[]);
});

test('equal checker scores show a tie and keeping the setting saves no model', async () => {
  const models = [{id:'a',name:'A'}, {id:'b',name:'B'}];
  const assessment = {
    assessmentEnabled:true, models, model:models[0], selectAssessmentModel:assert.fail,
    async checkSample(_model,input) {
      if (/^(Improve|Make)/.test(input.draft)) return {outcome:'clarification'};
      return {outcome:'recommendation', advice:{effort:/^(Diagnose|Compare)/.test(input.draft) ? 'high' : 'low'}};
    },
  };
  const f = fixture({assessment, window:{
    showQuickPick(items,options) {
      if (options.canPickMany) return items;
      assert.match(options.title,/2 models tied on matches and errors/);
      for (const result of items.slice(1)) assert.match(result.description,/^8\/8 matches/);
      assert.equal(items[0].description,'Automatic · A');
      return items[0];
    },
    showInformationMessage:(_message,_options,action) => action,
    withProgress:(_options,task) => task({report(){}},{onCancellationRequested(){return {dispose(){}};}}),
    showWarningMessage:assert.fail,
  }});
  await f.receive({type:'compareCheckers'});
  assert.equal(f.globalState.get('effortCheck.model'),undefined);
});
