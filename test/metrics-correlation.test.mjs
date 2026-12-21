import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssessmentController } from '../media/assessment/assessment-controller.mjs';
import { createAssessments } from '../src/assessment/assessment-host.cjs';
import { Metrics } from '../src/usage/metrics.cjs';
import { submit } from '../src/conversations/submission.cjs';

const model = { id: 'reply', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' };
const draft = 'Rename the Retry button to Try again in the failed-job dialog.';
const context = { draft, model, mode: 'chat' };
const storage = () => {
  const values = new Map();
  return { get: key => values.get(key), async update(key, value) { values.set(key, value); } };
};

function sidebar(metrics) {
  const requests = [], results = [];
  let id = 0;
  const checks = new AssessmentController(message => requests.push(message), () => ++id);
  const host = createAssessments({
    metrics, log: { info() {}, warn: assert.fail }, webview: { postMessage: data => results.push(data) },
    chat: { entries: [], connection: { chatModel: model } }, session: {}, tasks: {}, codexStore: {}, handover: { attachment() {} },
    getChecker: () => undefined,
    assessment: { assess: async () => ({ outcome: 'recommendation', advice: { effort: 'low' } }) },
  });
  return { checks, host, requests, results };
}

test('a turn finishing after sidebar recreation keeps its own check despite request ID reuse', async () => {
  const metrics = new Metrics(storage(), () => {}, assert.fail);
  const first = sidebar(metrics);
  const advice = await first.checks.assess(context, new AbortController().signal, 'manual', false);
  assert.equal(advice?.effort, 'low');
  first.host.recordLocal(first.requests[0]);
  const turns = [];
  const sessions = { chat: { send(draft, effort, attachment, task, options) {
    turns.push({ ...options, effort, turn: 'original' });
    return true;
  } }, codex: { send: assert.fail } };
  assert.ok(submit({ type: 'chatSend', requestId: 2, draft, modelId: model.id, effort: 'medium',
    recommendation: advice.effort, checkId: first.checks.checkId }, model, null, sessions));

  const second = sidebar(metrics);
  const pending = second.checks.assess({ ...context, correction: true }, new AbortController().signal, 'manual', true);
  assert.equal(second.requests[0].requestId, first.requests[0].requestId);
  await second.host.assess(second.requests[0]);
  second.checks.receive(second.results[0]);
  const adjusted = await pending;
  assert.equal(adjusted.effort, 'medium');
  metrics.record('chat', turns[0]);
  assert.equal(metrics.rows[2].assessment.provider, 'rules');
  assert.equal(metrics.rows[0].workflow, 'original');
  assert.notEqual(metrics.rows[1].workflow, 'original');
  metrics.record('chat', { turn: 'next', checkId: second.checks.checkId, effort: 'high', recommendation: adjusted.effort });
  assert.equal(metrics.rows[1].workflow, 'next');
  assert.equal(metrics.rows[3].assessment.provider, 'chatgpt');
  assert.equal(metrics.rows[3].recommendation, 'medium');
  assert.equal(metrics.rows[3].effort, 'high');
});

test('stale replies and cancellations cannot settle a new check with the same request number', async () => {
  const metrics = new Metrics(storage(), () => {}, assert.fail);
  const old = sidebar(metrics);
  const oldCheck = old.checks.assess(context, new AbortController().signal, 'manual', true);
  await old.host.assess(old.requests[0]);
  old.checks.receive(old.results[0]);
  await oldCheck;

  const current = sidebar(metrics);
  const pending = current.checks.assess(context, new AbortController().signal, 'manual', true);
  const run = current.host.assess(current.requests[0]);
  current.host.cancelRequest(old.requests[0]);
  assert.equal(current.checks.receive(old.results[0]), false);
  await run;
  assert.equal(current.checks.receive(current.results[0]), true);
  assert.equal((await pending).effort, 'low');
  assert.equal(metrics.rows.length, 2);
});

test('unchecked Work submissions and retained checks from a previous host stay unlinked', async () => {
  const disk = storage();
  const first = new Metrics(disk, () => {}, assert.fail);
  first.handle({ action: 'retain', enabled: true });
  const view = sidebar(first);
  view.checks.assess(context, new AbortController().signal, 'manual', false);
  view.host.recordLocal(view.requests[0]);
  const checkId = view.checks.checkId;
  const original = first.rows[0].workflow;
  const sessions = { chat: { send: assert.fail }, codex: {
    send(draft, effort, attachment, task, options) {
      first.record('codex', { ...options, effort, turn: 'unchecked' });
      return true;
    },
  } };
  assert.ok(submit({ type: 'codexSend', requestId: 1, modelId: model.id, draft, effort: 'high' }, null, model, sessions));
  assert.equal(first.rows[1].assessment, undefined);
  assert.equal(first.rows[0].workflow, original);
  await first.tail;

  const restarted = new Metrics(disk, () => {}, assert.fail);
  restarted.record('chat', { checkId, turn: 'another session' });
  assert.equal(restarted.rows[2].assessment, undefined);
  assert.equal(restarted.rows[0].workflow, original);
  restarted.record('check', { checkId: 'private draft text' });
  assert.equal(restarted.rows.at(-1).checkId, undefined);
});
