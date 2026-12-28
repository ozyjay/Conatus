const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChatSession } = require('../src/conversations/chat-session.cjs');
const {replyLocal} = require('../src/providers/ollama-chat.cjs');
const {qwenProfiles} = require('../src/providers/local-routing.cjs');

const publicRequest = 'Search the web for the latest Ollama release.';
const mixedReview = 'Review this patch and look up the latest release.';

test('local Guide checks search permission again before SearXNG dispatch', async t => {
  const toolCall = {function:{name:'lookup_web',arguments:{query:'Ollama release'}}};
  const selected = {tag:qwenProfiles.guide,id:'ollama/' + qwenProfiles.guide,automatic:true,efforts:['low']};
  const logs = [];
  const chat = new ChatSession({local:selected,chatModel:selected,
    reply(model,history,effort,signal,delta,research,usage,review) {
      return replyLocal(model,history,effort,signal,delta,research,'balanced',usage,review);
    }}, () => {}, undefined, undefined,
    (event, details) => logs.push({event, ...details}));
  let requests = [], lookups = 0, revoke = false;
  t.mock.method(global,'fetch',async (url, options) => {
    if (url === 'http://127.0.0.1:8888/search') {
      lookups++;
      return Response.json({results:[]});
    }
    if (url.endsWith('/show')) return Response.json({capabilities:['completion','tools'],thinking:{values:['low']}});
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const request = JSON.parse(options.body);
    requests.push(request);
    if (request.tools.some(tool => tool.function.name === 'lookup_web')) {
      if (revoke) chat.resetAccess('workspace changed');
      return Response.json({message:{tool_calls:[toolCall]},done:true});
    }
    return Response.json({message:{content:'Guide answer'},done:true});
  });
  /** @param {string} draft @param {string} tag @param {boolean} web
   * @param {{attachment?: {text:string}, options?: {reviewPrompt:string}, dispatches?:number}} [settings] */
  async function send(draft, tag, web, {attachment, options, dispatches = 0} = {}) {
    requests = [];
    lookups = 0;
    assert.ok(chat.setAccess({web}));
    assert.ok(chat.send(draft,'low',attachment,undefined,options));
    await new Promise(setImmediate);
    assert.ok(requests.length);
    assert.ok(requests.every(request => request.model === tag && request.think === 'low'));
    assert.equal(lookups,dispatches);
    assert.equal(chat.entries.at(-1).modelId,'ollama/' + tag);
    return chat.entries.at(-1);
  }
  await send('What is the current status of our migration?',qwenProfiles.guide,true);
  await send('Do not search the web. Debug this stack trace.',qwenProfiles.code,true);
  assert.match((await send(mixedReview,qwenProfiles.review,true)).searchNotice,/separate public request/);
  await send(publicRequest,qwenProfiles.research,false);
  await send(publicRequest,qwenProfiles.research,true,{attachment:{text:'private attachment'}});
  await send(publicRequest,qwenProfiles.review,true,{options:{reviewPrompt:'Inspect the existing result.'}});
  assert.match(requests[0].messages[0].content,/reviewing completed Work/);
  assert.doesNotMatch(requests[0].messages[0].content,/Plan title:|Response length:|mermaid/);
  revoke = true;
  assert.equal((await send(publicRequest,qwenProfiles.research,true)).status,'failed');
  assert.equal(requests.length,1);
  revoke = false;
  assert.equal((await send(publicRequest,qwenProfiles.research,true,{dispatches:1})).status,'completed');
  assert.deepEqual(logs.filter(log => log.event === 'Chat reply finished')
    .map(({profile,searchDecision,lookups,searchOutcome}) => [profile,searchDecision,lookups,searchOutcome]), [
    [qwenProfiles.guide,'no-public-request',0,'not-run'],
    [qwenProfiles.code,'no-public-request',0,'not-run'],
    [qwenProfiles.review,'review',0,'not-run'],
    [qwenProfiles.research,'web-off',0,'not-run'],
    [qwenProfiles.research,'attachment',0,'not-run'],
    [qwenProfiles.review,'review',0,'not-run'],
    [qwenProfiles.research,'allowed',0,'not-run'],
    [qwenProfiles.research,'allowed',1,'empty'],
  ]);
});

function streamingChat() {
  const turns = [];
  const updates = [];
  const saves = [];
  const connection = {
    chatModel: { id: 'model', efforts: ['low'] },
    reply(model, history, effort, signal, delta, research) {
      return new Promise((resolve, reject) => turns.push({ delta, research, resolve, reject }));
    },
  };
  const chat = new ChatSession(connection,
    () => updates.push(structuredClone(chat.snapshot())),
    record => saves.push(structuredClone(record)));
  chat.send('First', 'low');
  return { chat, turns, updates, saves };
}

test('Chat accumulates fragments immediately and publishes at most once per streaming interval', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { chat, turns, updates, saves } = streamingChat();
  const [turn] = turns;
  turn.delta('A');
  t.mock.timers.tick(32);
  turn.delta('B');
  turn.research.report({ url: 'https://example.org/' });
  assert.equal(chat.snapshot().entries[0].reply, 'AB');
  assert.equal(updates.length, 1);
  t.mock.timers.tick(1);
  assert.equal(updates.length, 2);
  assert.equal(updates[1].entries[0].reply, 'AB');
  assert.equal(updates[1].entries[0].references.length, 1);

  // One fragment per millisecond for 30 intervals.
  for (let i = 0; i < 990; i++) {
    turn.delta('c');
    t.mock.timers.tick(1);
  }
  assert.equal(updates.length, 2 + 30);
  assert.equal(updates.at(-1).entries[0].reply, 'AB' + 'c'.repeat(990));
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 2 + 30);
  assert.equal(saves.length, 1);
  turn.resolve('');
  await Promise.resolve();
});

test('Chat publishes completion immediately and ignores stale updates during the next turn', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { chat, turns, updates, saves } = streamingChat();
  const [turn] = turns;
  turn.delta('Partial');
  turn.resolve('Final reply');
  await Promise.resolve();
  assert.equal(updates.length, 2);
  assert.equal(updates[1].busy, false);
  assert.equal(updates[1].entries[0].status, 'completed');
  assert.equal(updates[1].entries[0].reply, 'Final reply');
  assert.equal(saves.length, 2);
  assert.equal(saves[0].entries[0].modelId, 'model');
  assert.equal(saves[1].entries[0].modelId, 'model');
  assert.deepEqual(saves[1].entries, updates[1].entries);

  chat.send('Next', 'low');
  turn.delta('late');
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 3);
  assert.equal(chat.snapshot().entries[0].reply, 'Final reply');
  turns[1].delta('New reply');
  t.mock.timers.tick(33);
  assert.equal(updates[3].entries[1].reply, 'New reply');
  turns[1].resolve('Done');
  await Promise.resolve();
});

test('Chat publishes stopping and interruption immediately even when the provider takes time to stop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { chat, turns, updates, saves } = streamingChat();
  const [turn] = turns;
  turn.delta('Partial');
  chat.stop();
  assert.equal(updates.length, 2);
  assert.equal(updates[1].stopping, true);
  assert.equal(updates[1].entries[0].reply, 'Partial');
  turn.delta('late');
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 2);
  turn.resolve('Ignored');
  await Promise.resolve();
  assert.equal(updates.length, 3);
  assert.equal(updates[2].busy, false);
  assert.equal(updates[2].entries[0].status, 'interrupted');
  assert.equal(updates[2].entries[0].reply, 'Partial');
  assert.deepEqual(saves[1].entries, updates[2].entries);
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 3);
});

test('a failed Chat reply publishes unsent progress immediately and cancels the pending update', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { turns, updates, saves } = streamingChat();
  turns[0].delta('Partial');
  turns[0].reject(new Error('Failed'));
  await Promise.resolve();
  assert.equal(updates.length, 2);
  assert.equal(updates[1].busy, false);
  assert.equal(updates[1].entries[0].status, 'failed');
  assert.equal(updates[1].entries[0].reply, 'Partial');
  assert.deepEqual(saves[1].entries, updates[1].entries);
  t.mock.timers.tick(1000);
  assert.equal(updates.length, 2);
});

test('Chat sends the selected effort and completed Chat history, discarding stopped replies from context', async () => {
  const calls = [];
  let turnFinished;
  const connection = {
    chatModel: { id: 'gpt-6.3-astra', efforts: ['low', 'high'] },
    reply(model, history, effort, signal, onDelta) {
      onDelta('Partial reply');
      return new Promise((resolve, reject) => {
        calls.push({ model, history, effort, resolve });
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  };
  const chat = new ChatSession(connection, () => {
    if (!chat.snapshot().busy) turnFinished?.();
  });
  const nextCompletion = () => new Promise(resolve => { turnFinished = resolve; });
  assert.equal(chat.send('First prompt', 'medium'), false);
  let done = nextCompletion();
  assert.equal(chat.send('First prompt', 'low'), true);
  assert.equal(chat.send('Concurrent prompt', 'low'), false);
  assert.equal(chat.snapshot().entries[0].reply, 'Partial reply');
  assert.equal(chat.snapshot().historyRevision, 0);
  calls[0].resolve('First full reply');
  await done;
  assert.equal(chat.snapshot().historyRevision, 1);

  done = nextCompletion();
  assert.equal(chat.send('Stopped prompt', 'high'), true);
  chat.stop();
  await done;
  assert.equal(chat.snapshot().entries[1].status, 'interrupted');
  assert.equal(chat.snapshot().historyRevision, 1);

  done = nextCompletion();
  assert.equal(chat.send('Follow-up prompt', 'high'), true);
  assert.equal(calls[2].effort, 'high');
  assert.deepEqual(calls[2].history, [
    { role: 'user', content: 'First prompt' },
    { role: 'assistant', content: 'First full reply' },
    { role: 'user', content: 'Follow-up prompt' },
  ]);
  calls[2].resolve('A follow-up reply');
  await done;
  chat.newConversation();
  assert.deepEqual(chat.snapshot().entries, []);
  assert.equal(chat.snapshot().historyRevision, 3);
});

test('Guide aggregates provider counts across rounds and records observed research calls', async () => {
  const first = {input:80,cached:0,output:20,reasoning:12,total:100};
  const connection = {
    chatModel: {id:'gpt-6.3-astra',efforts:['low']},
    async reply(_model, _history, _effort, signal, _delta, research, usage) {
      assert.equal(chat.snapshot().toolCalls,0);
      await research.execute({namespace:'conatus_clock',name:'local_time',arguments:'{}'},signal);
      assert.equal(chat.snapshot().toolCalls,1);
      usage(first);
      assert.deepEqual(chat.snapshot().tokenUsage,first);
      usage({input:120,cached:60,output:18,reasoning:8,total:138});
      return 'Finished';
    },
  };
  const chat = new ChatSession(connection, () => {});
  assert.ok(chat.send('Check the usage','low'));
  await new Promise(setImmediate);
  assert.equal(chat.snapshot().busy,false);
  assert.deepEqual(chat.snapshot().tokenUsage,{input:200,cached:60,output:38,reasoning:20,total:238});
  assert.equal(chat.snapshot().toolCalls,1);
  chat.newConversation();
  assert.equal(chat.snapshot().tokenUsage,undefined);
  assert.equal(chat.snapshot().toolCalls,undefined);
});

test('Guide reuses the latest pasted images in memory and restores text-only history', async () => {
  const histories = [];
  const connection = {
    chatModel:{id:'vision', efforts:['low']},
    async reply(model, history) {
      histories.push(history);
      return 'Image reply';
    },
  };
  const chat = new ChatSession(connection, () => {});
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(chat.send('', 'low', undefined, undefined, {images:[image]}), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(histories[0], [{role:'user', content:'', imageUrls:[image]}]);
  assert.equal(chat.snapshot().entries[0].imageCount, 1);
  assert.equal(JSON.stringify(chat.snapshot()).includes(image), false);
  assert.equal(chat.send('What else is visible?', 'low'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(histories[1][0].imageUrls, [image]);
  chat.restoreConversation({entries:structuredClone(chat.snapshot().entries)});
  assert.equal(chat.send('Summarise the conversation', 'low'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(histories[2][0], {role:'user', content:'[Pasted image]'});
});

test('Guide records the response length from settings or the draft override', async () => {
  const lengths = [];
  const connection = {
    chatModel: {id:'model', efforts:['low']},
    responseLength: 'concise',
    async reply(_model, _history, _effort, _signal, _delta, _research, _usage, _review, length) {
      lengths.push(length);
      return 'Reply.';
    },
  };
  const chat = new ChatSession(connection, () => {});
  assert.equal(chat.send('First question', 'low'), true);
  assert.equal(chat.snapshot().entries[0].responseLength, 'concise');
  await new Promise(setImmediate);
  connection.responseLength = 'balanced';
  assert.equal(chat.send('Second question', 'low', undefined, undefined, {responseLength:'detailed'}), true);
  await new Promise(setImmediate);
  assert.equal(chat.send('Third question', 'low'), true);
  await new Promise(setImmediate);
  assert.deepEqual(lengths, ['concise', 'detailed', 'balanced']);
  assert.deepEqual(chat.snapshot().entries.map(entry => entry.responseLength), lengths);
});

test('Continue restores a partial turn, preserves streamed progress and rejects stale requests', async () => {
  const calls = [];
  const failures = [];
  const connection = {
    chatModel: { id: 'model', efforts: ['low', 'high'] },
    responseLength: 'concise',
    async reply(model, history, effort, signal, delta, research, usage, review, responseLength) {
      calls.push({ history, effort, responseLength });
      if (calls.length === 1) {
        delta(' a');
        throw new DOMException('Expired', 'TimeoutError');
      }
      delta(' choice');
      return ' choice.';
    },
  };
  const chat = new ChatSession(connection, () => {}, undefined, reason => failures.push(reason));
  const entry = { draft: 'Explain', effort: 'low', responseLength:'detailed', reply: 'Make', status: 'failed', error: 'Failed' };
  chat.restoreConversation({ entries: [entry] });
  const request = { continuationId: chat.snapshot().continuationId, modelId: 'model', effort: 'high' };
  assert.equal(chat.continueReply({ ...request, modelId: 'old' }), false);
  assert.equal(chat.continueReply({ ...request, effort: 'max' }), false);
  assert.equal(chat.continueReply(request), true);
  assert.equal(chat.continueReply(request), false);
  await new Promise(setImmediate);
  assert.equal(entry.reply, 'Make a');
  assert.match(entry.error, /two minutes/);
  assert.deepEqual(failures, ['timeout']);
  assert.equal(chat.continueReply(request), false);
  assert.equal(chat.continueReply({ ...request, continuationId: chat.snapshot().continuationId }), true);
  await new Promise(setImmediate);
  assert.equal(calls[1].effort, 'high');
  assert.deepEqual(calls.map(call => call.responseLength), ['detailed', 'detailed']);
  assert.deepEqual(calls[1].history.slice(0, 2), [
    { role: 'user', content: 'Explain' }, { role: 'assistant', content: 'Make a' },
  ]);
  assert.match(calls[1].history[2].content, /Continue/);
  assert.equal(entry.reply, 'Make a choice.');
  assert.equal(entry.status, 'completed');
  assert.equal(chat.snapshot().entries.length, 1);
  assert.equal(chat.snapshot().continuationId, undefined);
  assert.equal(chat.historyRevision, 2);
});
