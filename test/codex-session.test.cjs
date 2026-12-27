const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { CodexSession, resolveModel } = require('../src/codex/codex-session.cjs');

const {workInstructions:developerInstructions} = require('../src/workspace/project-guidance.cjs');
const catalogue = [{
  id: 'listed',
  model: 'listed',
  displayName: 'Listed model',
  supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
  defaultReasoningEffort: 'low',
  isDefault: true,
}];

test('an unlisted configured model keeps its identity and sends with Codex defaults', async () => {
  const model = resolveModel({ model: 'custom', model_provider: 'custom', model_reasoning_effort: 'medium' }, catalogue);
  assert.deepEqual(model, { id: 'custom', name: 'custom', efforts: [], defaultEffort: '' });

  let complete;
  const completed = new Promise(resolve => { complete = resolve; });
  const calls = [];
  const session = new CodexSession({
    canUseWorkspace: () => true,
    onChange() {
      if (session.entries[0]?.status === 'completed') complete();
    },
  });
  session.model = model;
  session.cwd = process.cwd();
  session.server = {
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'thread/start') return { thread: { id: 'thread' } };
      if (method === 'thread/name/set') throw Error('Thread naming unavailable');
      return { turn: { id: 'turn', status: 'completed' } };
    },
  };

  assert.equal(session.send('Draft', 'medium'), false);
  assert.equal(session.send('Draft', ''), true);
  await completed;
  assert.deepEqual(calls, [
    { method: 'thread/start', params: { cwd: process.cwd(), model: 'custom', developerInstructions } },
    { method: 'thread/name/set', params: { threadId: 'thread', name: 'Cona · Draft' } },
    {
      method: 'turn/start',
      params: { threadId: 'thread', model: 'custom', input: [{ type: 'text', text: 'Draft', text_elements: [] }] },
    },
  ]);
});

test('listed models still use their advertised effort options', () => {
  assert.deepEqual(resolveModel({ model: 'listed', model_reasoning_effort: 'high' }, catalogue), {
    id: 'listed', name: 'Listed model', efforts: ['low', 'high'], defaultEffort: 'high',
  });
  assert.equal(resolveModel({ model_reasoning_effort: 'medium' }, catalogue).defaultEffort, 'low');
});

test('native Plan renders Codex plan items and explicitly returns to execution on the same thread', async () => {
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  session.configureModels({model:'listed'}, catalogue);
  session.planAvailable = true;
  session.cwd = process.cwd();
  const turns = [];
  session.server = {async request(method, params) {
    if (method === 'thread/start') return {thread:{id:'thread'}};
    if (method === 'thread/goal/get') return {goal:null};
    if (method === 'turn/start') {
      turns.push(params);
      return {turn:{id:'turn-' + turns.length, status:'inProgress'}};
    }
    return {};
  }};
  assert.equal(session.send('Plan the migration', 'high', undefined, undefined, {workMode:'plan'}), true);
  await new Promise(resolve => setImmediate(resolve));
  const ids = {threadId:'thread', turnId:'turn-1', itemId:'plan'};
  session.notify('item/plan/delta', {...ids,delta:'## Proposed'});
  assert.equal(session.entries[0].reply, '## Proposed');
  const plan = {type:'plan',id:'plan',text:'## Proposed plan\nRun the migration tests.'};
  session.notify('item/completed', {...ids,item:plan});
  session.notify('turn/completed', {...ids,turn:{id:ids.turnId,status:'completed'}});
  assert.equal(session.entries[0].plan, plan.text);
  assert.equal(session.send('Implement the approved plan', 'low', undefined, undefined), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(turns.map(turn => [turn.threadId, turn.collaborationMode]), [
    ['thread',{mode:'plan',settings:{model:'listed',reasoning_effort:'high',developer_instructions:null}}],
    ['thread',{mode:'default',settings:{model:'listed',reasoning_effort:'low',developer_instructions:null}}],
  ]);
});

test('native Goal owns continuation, preserves configured effort and pauses before interrupting', async () => {
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  session.configureModels({model:'listed'}, catalogue);
  session.planAvailable = true;
  session.cwd = process.cwd();
  let goal = null;
  const methods = [];
  session.server = {async request(method, params) {
    methods.push(method);
    if (method === 'thread/start') return {thread:{id:'thread'}};
    if (method === 'thread/goal/get') return {goal};
    if (method === 'thread/settings/update') {
      assert.equal(params.collaborationMode.mode, 'default');
      assert.equal(params.collaborationMode.settings.reasoning_effort, 'high');
      assert.equal(params.sandboxPolicy, undefined);
    }
    if (method === 'thread/goal/set') {
      assert.equal(params.origin, 'user');
      goal = {threadId:'thread',objective:params.objective ?? goal?.objective,status:params.status,
        tokensUsed:0,timeUsedSeconds:0,tokenBudget:null};
      session.notify('thread/goal/updated',{threadId:'thread',goal});
      return {goal};
    }
    return {};
  }};
  const send = () => session.send('Verify the migration tests pass', 'high', undefined, undefined, {workMode:'goal'});
  assert.ok(send());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.snapshot().goal?.status,'active');
  assert.equal(methods.includes('turn/start'),false);
  const notify = (method, id, status) => session.notify(method,{threadId:'thread',turn:{id,status}});
  notify('turn/started','first','inProgress');
  notify('turn/completed','first','completed');
  assert.ok(session.goalRunning);
  assert.equal(session.send('Run a second workflow','high',undefined,undefined),false);
  notify('turn/started','second','inProgress');
  assert.ok(session.entries[1].goalContinuation);
  await session.stop();
  assert.deepEqual(methods.slice(-2),['thread/goal/set','turn/interrupt']);
  assert.equal(session.snapshot().goal?.status,'paused');
  notify('turn/completed','second','interrupted');
  assert.equal(session.goalRunning,false);
  assert.ok(await session.goalAction('resume','thread','high'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.snapshot().goal?.status,'active');
  assert.equal(methods.filter(method => method === 'thread/start').length,1);
});

test('resumed Work counts the latest report and subsequent turn usage without thread lifetime totals', async () => {
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  session.configureModels({model:'listed'}, catalogue);
  session.cwd = process.cwd();
  session.restoreConversation({threadId:'thread',cwd:session.cwd});
  session.server = {async request(method) {
    if (method === 'thread/resume') return {thread:{id:'thread'}};
    return {turn:{id:'turn',status:'inProgress'}};
  }};
  assert.ok(session.send('Continue','low',undefined,undefined));
  await new Promise(resolve => setImmediate(resolve));
  const usage = (input, output) => ({inputTokens:input,cachedInputTokens:0,outputTokens:output,reasoningOutputTokens:0,totalTokens:input + output});
  const report = (total,last) => session.notify('thread/tokenUsage/updated',{threadId:'thread',turnId:'turn',tokenUsage:{total,last}});
  report(usage(9500050,28400),usage(50,20));
  assert.equal(session.snapshot().tokenUsageObserved,true);
  assert.deepEqual(session.snapshot().tokenUsage,{input:50,cached:0,output:20,reasoning:0,total:70});
  report(usage(9500065,28410),usage(15,10));
  assert.equal(session.snapshot().tokenUsage?.total,95);
  session.notify('turn/completed',{threadId:'thread',turn:{id:'turn',status:'completed'}});
  assert.equal(session.snapshot().tokenUsage?.total,95);
});

test('Work sends pasted images on turn/start and saves only their count', async () => {
  const calls = [];
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  session.configureModels({model:'listed'}, [{...catalogue[0], inputModalities:['text', 'image']}]);
  session.cwd = process.cwd();
  session.server = {async request(method, params) {
    calls.push({method, params});
    if (method === 'thread/start') return {thread:{id:'thread'}};
    return {turn:{id:'turn', status:'inProgress'}};
  }};
  const url = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(session.send('', 'high', undefined, undefined, {images:[url]}), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls[1], {method:'thread/name/set', params:{threadId:'thread', name:'Cona · Pasted image'}});
  assert.deepEqual(calls.at(-1), {method:'turn/start', params:{
    threadId:'thread', model:'listed', effort:'high', input:[{type:'image', url}],
  }});
  assert.equal(session.snapshot().entries[0].imageCount, 1);
  assert.equal(JSON.stringify(session.snapshot()).includes(url), false);
});

test('an unlisted OpenAI model uses documented efforts with API key authentication', () => {
  const model = 'gpt-6.2-sol';
  const config = { model, model_provider: 'openai', model_reasoning_effort: 'high' };
  assert.deepEqual(resolveModel(config, catalogue, 'apiKey'), {
    id: model, name: model, efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high',
  });
  assert.equal(resolveModel({ model }, catalogue, 'apiKey').defaultEffort, 'medium');
  assert.deepEqual(resolveModel({ ...config, model_provider: 'custom' }, catalogue).efforts, []);
  assert.deepEqual(resolveModel(config, [{ ...catalogue[0], model }]).efforts, ['low', 'high']);
  assert.deepEqual(resolveModel(config, [{ ...catalogue[0], model, supportedReasoningEfforts: [] }]).efforts, []);
});

test('ChatGPT uses the visible Codex catalogue and can submit on a thread saved with an unavailable model', async () => {
  const config = { model: 'gpt-6.2-sol', model_reasoning_effort: 'medium' };
  const hidden = { ...catalogue[0], id: 'hidden', model: 'hidden', hidden: true };
  const turnError = JSON.stringify({ status: 400, error: { subreason: 'model_not_in_accessible_catalog' } });
  const cwd = process.cwd();
  const calls = [];
  let finish;
  const completed = new Promise(resolve => { finish = resolve; });
  const session = new CodexSession({
    canUseWorkspace: () => true,
    onChange() {
      if (session.entries[1]?.status === 'completed') finish();
    },
  });
  session.model = resolveModel(config, [hidden, ...catalogue], 'chatgpt');
  assert.deepEqual(session.model, {
    id: 'listed', name: 'Listed model', efforts: ['low', 'high'], defaultEffort: 'low', unavailableModel: config.model,
  });
  assert.throws(() => resolveModel(config, [hidden], 'chatgpt'), /listed no alternative/);
  session.cwd = cwd;
  session.restoreConversation({
    threadId: 'saved-thread', cwd, entries: [{ status: 'failed', draft: 'Build the first milestone.', error: turnError }],
  });
  assert.equal(session.entries[0].error, 'This task model is unavailable for your Codex account.');
  session.server = {
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'thread/resume') return {thread:{id:params.threadId}};
      return { turn: { id: 'turn', status: 'completed' } };
    },
  };
  assert.equal(session.send(session.entries[0].draft, 'medium'), false);
  assert.equal(session.send(session.entries[0].draft, 'high'), true);
  await completed;
  assert.deepEqual(calls, [
    { method: 'thread/resume', params: { threadId: 'saved-thread', cwd, model: 'listed', developerInstructions } },
    { method: 'turn/start', params: { threadId: 'saved-thread', model: 'listed', effort: 'high',
      input: [{ type: 'text', text: 'Build the first milestone.', text_elements: [] }] } },
  ]);
});

test('retry status remains active, ignores stale events and clears after completion', async () => {
  const session = new CodexSession({ canUseWorkspace: () => true, onChange() {} });
  session.model = resolveModel({}, catalogue);
  session.cwd = process.cwd();
  session.threadId = 'thread';
  session.threadLoaded = true;
  session.server = { async request() { return { turn: { id: 'turn', status: 'inProgress' } }; } };
  session.send('Build the match.', 'high');
  await new Promise(resolve => setImmediate(resolve));
  const event = { threadId: 'thread', turnId: 'turn' };
  session.notify('error', { ...event, willRetry: true, error: { codexErrorInfo: 'serverOverloaded' } });
  assert.equal(session.snapshot().taskStatus, 'OpenAI servers are busy. Codex will retry automatically.');
  assert.equal(session.snapshot().busy, true);
  session.notify('item/started', { ...event, turnId: 'old', item: { type: 'reasoning' } });
  assert.match(session.snapshot().taskStatus, /servers are busy/);
  session.notify('item/started', { ...event, item: { type: 'reasoning' } });
  assert.equal(session.snapshot().taskStatus, 'Thinking…');
  session.notify('thread/status/changed', { threadId: 'thread', status: {
    type: 'active', activeFlags: ['waitingOnApproval'],
  } });
  assert.equal(session.snapshot().taskStatus, 'Waiting for your approval…');
  session.notify('item/agentMessage/delta', { ...event, itemId: 'reply', delta: 'Done.' });
  assert.equal(session.snapshot().taskStatus, 'Writing a response…');
  session.notify('turn/completed', { ...event, turn: { id: 'turn', status: 'completed' } });
  assert.equal(session.snapshot().taskStatus, '');
  assert.equal(session.snapshot().busy, false);
});

test('tool activity updates in place and stays scoped to the active turn', () => {
  const session = new CodexSession({ canUseWorkspace: () => true, onChange() {} });
  session.model = resolveModel({}, catalogue);
  session.cwd = process.cwd();
  session.activityDirectories = [session.cwd];
  session.threadId = 'thread';
  session.threadLoaded = true;
  session.server = { async request() { return { turn: { id: 'turn', status: 'inProgress' } }; } };
  assert.equal(session.send('Check tests.', 'low'), true);

  const command = {
    type: 'commandExecution', id: 'command', command: 'npm test', status: 'inProgress',
    exitCode: null, aggregatedOutput: 'Output remains on the server.',
  };
  const changedFile = {
    type: 'fileChange', id: 'patch', status: 'inProgress',
    changes: [{ path: path.join(process.cwd(), 'old name.js'), kind: {
      type: 'update', move_path: path.join(process.cwd(), 'new name.js'),
    } }],
  };
  const event = { threadId: 'thread', turnId: 'turn' };
  session.notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
  session.notify('item/started', { ...event, turnId: 'old-turn', item: command });
  assert.deepEqual(session.snapshot().entries[0].activities, []);
  session.notify('item/agentMessage/delta', { ...event, itemId:'intro', delta:'Checking tests.' });
  session.notify('item/started', { ...event, item: command });
  session.notify('item/completed', { ...event, item: { ...command, status: 'failed', exitCode: 1 } });
  session.notify('item/started', { ...event, item: changedFile });
  session.notify('item/agentMessage/delta', { ...event, itemId:'result', delta:'Found a failure.' });
  session.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'interrupted' } });

  assert.deepEqual(session.snapshot().entries[0].activities, [
    { id: 'command', afterReply:1, kind: 'command', status: 'failed', lines: ['npm test'], exitCode: 1 },
    {
      id: 'patch', afterReply:1, kind: 'files', status: 'interrupted',
      lines: ['old name.js → new name.js'], exitCode: null,
    },
  ]);
  assert.deepEqual(session.snapshot().entries[0].replyBreaks, [15,33]);
});

test('a restored Codex conversation resumes its original thread before sending', async () => {
  const calls = [];
  let finish;
  const completed = new Promise(resolve => { finish = resolve; });
  const session = new CodexSession({
    canUseWorkspace: () => true,
    onChange() {
      if (session.entries[1]?.status === 'completed') finish();
    },
  });
  const cwd = process.cwd();
  session.model = resolveModel({}, catalogue);
  session.cwd = cwd;
  session.restoreConversation({
    threadId: 'saved-thread', cwd, entries: [{ status: 'completed', draft: 'First.', reply: 'Prior reply.' }],
  });
  session.server = {
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'thread/resume') return {thread:{id:params.threadId}};
      return { turn: { id: 'turn', status: 'completed' } };
    },
  };
  assert.equal(session.send('Follow up.', 'low'), true);
  await completed;
  assert.deepEqual(calls, [
    { method: 'thread/resume', params: { threadId: 'saved-thread', cwd, model: 'listed', developerInstructions } },
    { method: 'turn/start', params: { threadId: 'saved-thread', model: 'listed',
      input: [{ type: 'text', text: 'Follow up.', text_elements: [] }], effort: 'low' } },
  ]);
  assert.equal(session.entries[0].reply, 'Prior reply.');
});

test('Codex restores visible preferences and sends the selected model on the same thread', async () => {
  const alternative = {
    ...catalogue[0], id: 'catalogue-id', model: 'alternate', displayName: 'Alternate', isDefault: false,
    supportedReasoningEfforts: [{ reasoningEffort: 'max' }], defaultReasoningEffort: 'max',
  };
  const hidden = { ...alternative, model: 'hidden', hidden: true };
  const session = new CodexSession({
    modelPreference: 'alternate', canUseWorkspace: () => true, onChange() {},
  });
  session.configureModels({ model: 'listed' }, [...catalogue, alternative, hidden]);
  assert.deepEqual(session.snapshot().modelOptions, [
    { id: 'listed', name: 'Listed model' }, { id: 'alternate', name: 'Alternate' },
  ]);
  assert.equal(session.snapshot().automaticModel, 'Listed model');
  assert.equal(session.model.id, 'alternate');
  assert.equal(session.selectModel('hidden'), false);
  assert.equal(session.selectModel('unknown'), false);
  assert.equal(session.send('Wrong effort', 'low'), false);
  const calls = [];
  session.server = { async request(method, params) {
    calls.push({ method, ...params });
    if (method === 'thread/start') return { thread: { id: 'shared' } };
    return { turn: { id:'turn', status: 'completed' } };
  } };
  assert.equal(session.send('First', 'max'), true);
  assert.equal(session.selectModel(''), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.selectModel(''), true);
  assert.equal(session.snapshot().modelPreference, '');
  assert.equal(session.send('Second', 'low'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(c => [c.method, c.threadId, c.model, c.effort]), [
    ['thread/start', undefined, 'alternate', undefined],
    ['thread/name/set', 'shared', undefined, undefined],
    ['turn/start', 'shared', 'alternate', 'max'],
    ['turn/start', 'shared', 'listed', 'low'],
  ]);
});

test('a draft model is refreshed before sending and leaves the configured model in place', async () => {
  const alternate = {...catalogue[0], id:'alternate', model:'alternate', isDefault:false,
    supportedReasoningEfforts:[{reasoningEffort:'medium'}], defaultReasoningEffort:'medium'};
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  session.configureModels({model:'listed'}, [...catalogue, alternate], 'chatgpt');
  const calls = [];
  let liveModels = [...catalogue, alternate];
  session.server = {async request(method, params) {
    calls.push({method,...params});
    if (method === 'model/list') return {data:liveModels};
    if (method === 'thread/start') return {thread:{id:'shared'}};
    return {turn:{id:'turn',status:'completed'}};
  }};
  assert.equal(await session.refreshDraftModel('alternate','medium','listed'),true);
  assert.equal(session.send('First','medium',undefined,undefined,{modelId:'alternate'}),true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.model.id,'listed');
  assert.equal(session.send('Second','low'),true);
  await new Promise(resolve => setImmediate(resolve));
  liveModels = catalogue;
  assert.equal(await session.refreshDraftModel('alternate','medium','listed'),false);
  assert.equal(session.send('Unavailable','medium',undefined,undefined,{modelId:'alternate'}),false);
  assert.deepEqual(calls.filter(call => call.method === 'turn/start').map(call => [call.threadId,call.model,call.effort]),[
    ['shared','alternate','medium'],['shared','listed','low'],
  ]);
  assert.deepEqual(session.snapshot().entries.map(entry => entry.modelId),['alternate','listed']);
});

test('a missing preference falls back to the CLI model without losing the saved choice', () => {
  const session = new CodexSession({ modelPreference: 'missing', onChange() {} });
  session.configureModels({ model: 'custom', model_provider: 'custom' }, catalogue);
  assert.equal(session.model.id, 'custom');
  assert.equal(session.snapshot().modelPreference, 'missing');
  session.configureModels({}, [...catalogue, { ...catalogue[0], model: 'missing' }]);
  assert.equal(session.model.id, 'missing');
  session.disconnect(new Error('Closed'));
  assert.equal(session.selectModel('listed'), false);
  assert.deepEqual(session.snapshot().modelOptions, []);
});

test('fallback checks the latest catalogue and selected effort before opening a thread', async () => {
  for (const data of [
    [],
    [{ ...catalogue[0], model:'replacement', id:'replacement' }],
    [{ ...catalogue[0], supportedReasoningEfforts:[{reasoningEffort:'low'}] }],
  ]) {
    const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
    session.configureModels({model:'missing'}, catalogue, 'chatgpt');
    const calls = [];
    session.server = { async request(method) {
      calls.push(method);
      return {data};
    }};
    assert.ok(session.send('Keep this draft', 'high'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['model/list']);
    assert.equal(session.entries[0].status, 'failed');
    assert.equal(session.entries[0].draft, 'Keep this draft');
    assert.match(session.entries[0].error, /availability changed/);
    assert.equal(session.model?.id, data[0]?.model);
    if (!data.length) assert.equal(session.send('Blocked','high'), false);
  }
});

test('a rejected fallback stays excluded across catalogue checks without automatic replay', async () => {
  const session = new CodexSession({canUseWorkspace:() => true, onChange() {}});
  const data = [...catalogue, {...catalogue[0], id:'other', model:'other', isDefault:false}];
  session.configureModels({model:'missing'}, data, 'chatgpt');
  const calls = [];
  session.server = { async request(method, params) {
    calls.push(method);
    if (method === 'model/list') return {data};
    if (method === 'thread/start') return {thread:{id:'thread'}};
    if (params.model === 'listed') return {turn:{id:'first',status:'failed',
      error:{message:JSON.stringify({error:{subreason:'model_not_in_accessible_catalog'}})}}};
    return {turn:{id:'next',status:'completed'}};
  }};
  assert.ok(session.send('Draft','low'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls,['model/list','thread/start','thread/name/set','turn/start']);
  assert.match(session.entries[0].error,/rejected listed/);
  assert.equal(session.model.id,'other');
  assert.equal(session.selectModel('listed'),false);
  assert.ok(session.send('Reviewed retry','high'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.slice(4),['model/list','turn/start']);
  assert.equal(session.entries[1].status,'completed');
  assert.equal(session.selectModel('listed'),false);
});
