const assert = require('node:assert/strict');
const { test } = require('node:test');
const { listLocalModels, assessWithOllama } = require('../src/providers/ollama-assessment.cjs');

const input = {
  draft: 'Go ahead.', mode: 'codex', allowedEfforts: ['low', 'medium'],
  history: [{ user: 'Change the button', assistant: 'Which one?' }],
  handover: { source: 'chat', text: 'Rename Retry to Try again.' },
};

test('Ollama rechecks local tags before sending draft content', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url === 'http://127.0.0.1:11434/api/tags') {
      return Response.json({ models: [
        { name: 'small:latest', size: 100 },
        { name: 'big:cloud', size: 100 },
        { name: 'remote', size: 100, remote_host: 'example.test' },
        { name: 'embed', size: 100, capabilities: ['embedding'] },
      ] });
    }
    assert.equal(url, 'http://127.0.0.1:11434/api/show');
    assert.deepEqual(JSON.parse(options.body), { model: 'small:latest' });
    return Response.json({ remote_model: 'other', capabilities: ['completion'] });
  });
  assert.deepEqual(await listLocalModels(), ['small:latest']);
  await assert.rejects(assessWithOllama('small:latest', input, new AbortController().signal), /local completion/);
  assert.equal(calls.length, 2);
});

test('Ollama uses approved context and filters unsupported efforts', async t => {
  const { signal } = new AbortController();
  let effort = 'low';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.signal, signal);
    if (url.endsWith('/show')) return Response.json({ capabilities: ['completion', 'thinking'] });
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(body.messages[1].content), input);
    assert.equal(body.think, false);
    const content = JSON.stringify({ kind: 'recommend', purpose: 'Rename.', work: 'Edit.', reason: 'Small.', effort });
    return Response.json({ done: true, message: { content } });
  });
  const result = await assessWithOllama('small', input, signal);
  assert.ok(result.advice && 'effort' in result.advice);
  assert.equal(result.advice.effort, 'low');
  assert.equal(result.contextSource, 'chat');
  assert.equal(result.contextTurns, 1);
  effort = 'high';
  assert.equal((await assessWithOllama('small', input, signal)).advice, null);
});

test('Ollama preserves the multiline draft and can clarify when comparing candidates', async t => {
  const candidates = [{id:'current', efforts:['medium']}, {id:'alternate', efforts:['high']}];
  const comparison = {...input, draft:'Improve the model picker.\nKeep Guide and Work separate.',
    targetModel:'current', allowedEfforts:['medium'], candidateModels:candidates};
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/show')) return Response.json({capabilities:['completion']});
    const {messages} = JSON.parse(options.body);
    assert.deepEqual(messages.map(message => message.role), ['system', 'user']);
    assert.deepEqual(JSON.parse(messages[1].content), comparison);
    return Response.json({done:true, message:{content:JSON.stringify({
      kind:'clarify', question:'Which part of selection should improve?',
    })}});
  });
  const result = await assessWithOllama('small', comparison, new AbortController().signal);
  assert.equal(result.outcome, 'clarification');
  assert.deepEqual(result.advice, {question:'Which part of selection should improve?'});
});

test('Gemma rubric uses variant profiles and exact installed thinking controls', async t => {
  const target = {id:'ollama/gemma4:12b', efforts:['off','on'], profile:'gemma4-12b'};
  const alias = {id:'ollama/gemma4:64k', efforts:['off','on'], profile:'gemma4-26b', configuredContext:65536};
  const context = {...input, mode:'chat', targetModel:target.id, targetProfile:target.profile,
    allowedEfforts:target.efforts, candidateModels:[target,alias]};
  let effort = 'on';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/show')) return Response.json({capabilities:['completion','thinking']});
    const {messages} = JSON.parse(options.body);
    assert.match(messages[0].content, /gemma4:12b: Gemma 4 12B Unified/);
    assert.match(messages[0].content, /gemma4:64k: Gemma 4 26B A4B/);
    assert.match(messages[0].content, /use off for narrow writing.*on for investigation/);
    return Response.json({done:true, message:{content:JSON.stringify({
      kind:'recommend', modelId:alias.id, effort, purpose:'Explain the failure.',
      work:'Trace the restart path.', reason:'The diagnosis needs multiple steps.',
    })}});
  });
  const result = await assessWithOllama('checker',context,AbortSignal.timeout(5000));
  assert.equal(result.advice?.effort, 'on');
  effort = 'high';
  assert.equal((await assessWithOllama('checker',context,AbortSignal.timeout(5000))).outcome, 'unsupported-effort');
});
