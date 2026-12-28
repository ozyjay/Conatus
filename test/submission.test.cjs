const assert = require('node:assert/strict');
const { test } = require('node:test');
const { submit } = require('../src/conversations/submission.cjs');

const chat = { id: 'reply' };
const codex = { id: 'task' };
const request = { type: 'chatSend', modelId: chat.id, draft: '  Explain  ', effort: 'low', requestId: 1 };

const never = { chat: { send: assert.fail }, codex: { send: assert.fail } };

test('ordinary Guide and Work messages dispatch directly without handover', () => {
  for (const mode of ['chat', 'codex']) {
    const message = { ...request, type: mode + 'Send', modelId: mode === 'chat' ? chat.id : codex.id,
      effort: mode === 'chat' ? '' : 'high', recommendation: 'medium', applied: false, checkId: 7 };
    for (const accepted of [true, false]) {
      const calls = [];
      const sessions = { ...never, [mode]: { send(...args) { calls.push(args); return accepted; } } };
      assert.equal(submit(message, chat, codex, sessions), accepted);
      assert.deepEqual(calls, [[request.draft, message.effort, undefined, undefined,
        { recommendation: 'medium', applied: false, checkId: 7, origin: undefined }]]);
    }
  }
});

test('only Guide submissions can carry a recognised response length', () => {
  assert.equal(submit({...request, responseLength:'arbitrary'}, chat, codex, never), false);
  assert.equal(submit({...request, type:'codexSend', modelId:codex.id, responseLength:'concise'}, chat, codex, never), false);
  const sessions = {...never, chat:{send(draft, effort, attachment, task, options) {
    assert.equal(effort, request.effort);
    assert.equal(options.responseLength, 'concise');
    return true;
  }}};
  assert.equal(submit({...request, responseLength:'concise'}, chat, codex, sessions), true);
});

test('image-only sends validate attachments at the host boundary', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAarVyFEAAAAASUVORK5CYII=';
  const message = {...request, draft:''};
  for (const images of [[], [png, png, png, png, png], ['https://example.test/photo.png'],
    [png.replace('image/png', 'image/jpeg')], ['data:image/png;base64,' + 'A'.repeat(7 * 1024 * 1024)]]) {
    assert.equal(submit({...message, images}, chat, codex, never), false);
  }
  const sessions = {...never, chat:{send(draft, effort, context, task, options) {
    assert.equal(draft, '');
    assert.equal(effort, 'low');
    assert.deepEqual(options.images, [png]);
    return true;
  }}};
  assert.equal(submit({...message, images:[png]}, chat, codex, sessions), true);
});

test('reviewed context carries its origin and is restored only on rejection', () => {
  const message = { ...request, attachmentId: 'reviewed', correction: 'task', checkId: 8,
    recommendation: 'low', applied: true };
  const attachment = { text: 'approved brief' };
  for (const accepted of [true, false]) {
    const events = [];
    const handover = {
      takeAttachment(mode, id) {
        events.push([mode, id]);
        return { attachment, origin: 'source', restore() { events.push('restore'); } };
      },
    };
    const sessions = { ...never, chat: {
      tasks: () => [{ id: 'task', summary: 'reviewed result' }],
      send(draft, effort, context, task, options) {
        events.push('send');
        assert.equal(context, attachment);
        assert.deepEqual(options, { origin: 'source', correction: 'task', recommendation: 'low', applied: true, checkId: 8 });
        return accepted;
      },
    } };
    assert.equal(submit(message, chat, codex, sessions, handover), accepted);
    assert.deepEqual(events, [['chat', 'reviewed'], 'send', ...(accepted ? [] : ['restore'])]);
  }
});

test('missing or stale reviewed context never falls back to an ordinary send', () => {
  const message = { ...request, attachmentId: 'stale' };
  assert.equal(submit(message, chat, codex, never), false);
  assert.equal(submit(message, chat, codex, never, { takeAttachment: () => undefined }), false);
});

test('only Guide accepts a correction matching a task with a summary', () => {
  const options = [];
  const send = (...args) => { options.push(args[4]); return true; };
  const sessions = { chat: { send, tasks: () => [{ id: 'done', summary: 'result' }, { id: 'pending' }] }, codex: { send } };
  for (const correction of ['unknown', 'pending', 'done']) {
    assert.ok(submit({ ...request, correction }, chat, codex, sessions));
  }
  assert.ok(submit({ ...request, type: 'codexSend', modelId: codex.id, correction: 'done' }, chat, codex, sessions));
  assert.deepEqual(options.map(o => o.correction), [undefined, undefined, 'done', undefined]);
});

test('ignores malformed submissions without sending or acknowledging them', () => {
  for (const fields of [
    { type: 'unknown' }, { draft: ' \n ' }, { draft: 42 }, { effort: null },
    { requestId: undefined }, { requestId: '1' }, { requestId: 1.5 }, { requestId: 2 ** 53 },
  ]) {
    assert.equal(submit({ ...request, ...fields }, chat, codex, never), undefined);
  }
});

test('rejects stale or unavailable models without sending to either mode', () => {
  assert.equal(submit({ ...request, modelId: codex.id }, chat, codex, never), false);
  assert.equal(submit({ ...request, type: 'codexSend' }, chat, codex, never), false);
  assert.equal(submit({ ...request, modelId: undefined }, chat, codex, never), false);
  assert.equal(submit(request, undefined, codex, never), false);
  assert.equal(submit({ ...request, type: 'codexSend' }, chat, null, never), false);
});
