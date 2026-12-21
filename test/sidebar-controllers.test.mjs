import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { AssessmentController } from '../media/assessment/assessment-controller.mjs';
import { Composer } from '../media/composer/composer.mjs';
import { createDraftController } from '../media/composer/draft-controller.mjs';
import { createPreferences } from '../media/settings/preferences.mjs';
import { createSessionController, disconnectedModel } from '../media/composer/session-controller.mjs';
import { workflowControls } from '../media/workflow/workflow.mjs';

const guide = { id: 'reply', defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] };
const work = { id: 'task', defaultEffort: 'high', efforts: ['medium', 'high'] };

test('allocation limits submit only from a valid and explicitly approved Work preview', t => {
  const {window} = new JSDOM(readFileSync(new URL('../media/index.html',import.meta.url),'utf8'));
  const globals = /** @type {Record<string,any>} */ (globalThis);
  globals.document = window.document;
  globals.Option = window.Option;
  t.after(() => { delete globals.document; delete globals.Option; window.close(); });
  const el = id => /** @type {HTMLInputElement} */ (window.document.getElementById(id));
  const change = id => el(id)?.dispatchEvent(new window.Event('change'));
  const controls = workflowControls(assert.fail, () => ({chatModel:guide}), {chat:'medium'}, () => {}, () => {});
  controls.receive({version:1,env:{model:guide.id}});
  controls.begin('Update the fixture','- [ ] M1 - Add the fixture\n- [ ] M2 - Document the fixture',undefined);
  assert.deepEqual(controls.fields(),{});
  el('automate').checked = true;
  change('automate');
  el('flow-policy').value = 'complete';
  change('flow-policy');
  el('flow-commit').checked = false;
  el('flow-work-adaptive').checked = true;
  change('flow-work-adaptive');
  assert.equal(controls.fields().automation?.workBudget,undefined);
  el('flow-budget').checked = true;
  change('flow-budget');
  assert.equal(el('flow-budget-limits').hidden,false);
  assert.deepEqual(controls.fields().automation?.workBudget,{maxEffort:'high',tokens:100000,minutes:30,tools:100});
  el('flow-budget-tokens').value = '0';
  assert.equal(controls.valid(),false);
  controls.share(false);
  assert.deepEqual(controls.fields(),{});
  assert.equal(el('flow-budget-limits').hidden,true);
});

function fixture() {
  const messages = [];
  const post = message => messages.push(message);
  let id = 0;
  const nextRequestId = () => ++id;
  const checks = new AssessmentController(post, nextRequestId);
  const composer = new Composer({
    mode: 'chat', model: disconnectedModel, trigger: 'manual', onChange() {},
    assess: (context, signal) => drafts.assess(context, signal),
  });
  const sessions = createSessionController({
    composer, settings: createPreferences({}, post), post, invalidateResearch() {}, render() {},
  });
  const handover = {
    pending: /** @type {{id:string} | undefined} */ (undefined),
    get attachment() { return this.pending; },
    set attachment(value) { this.pending = value; },
  };
  const drafts = createDraftController({ composer, sessions, handover, checks, nextRequestId, post });
  sessions.updateAssessment({ enabled: true, chatModel: guide, modelId: 'checker' });
  sessions.updateCodex({ model: work, entries: [], historyRevision: 0 });
  return { sessions, composer, drafts, handover, messages, checks };
}

test('session changes cancel only affected checks and restore effort by destination', async () => {
  const { sessions, composer, messages, checks } = fixture();
  sessions.selectEffort('low');
  composer.edit('Review the changes');
  const pending = composer.checkDraft();
  const request = messages.at(-1);
  sessions.updateCodex({ model: work, entries: [], historyRevision: 1 });
  assert.equal(messages.at(-1), request);
  sessions.useMode('codex');
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: request.requestId, checkId: request.checkId });
  assert.equal(checks.receive({ requestId: request.requestId, result: { advice: { effort: 'high' } } }), false);
  await pending;
  assert.equal(composer.advice, null);
  assert.equal(composer.effort, 'high');
  sessions.selectEffort('medium');
  sessions.useMode('chat');
  assert.equal(composer.effort, 'low');
  sessions.useMode('codex');
  assert.equal(composer.effort, 'medium');
  assert.equal(composer.draft, 'Review the changes');
});

test('model changes block only their destination until its acknowledgement', () => {
  const { sessions, composer, drafts, messages } = fixture();
  composer.edit('Explain this');
  sessions.selectModel('chat', 'another');
  assert.equal(drafts.send(), false);
  sessions.useMode('codex');
  assert.equal(drafts.canSend(), true);
  sessions.selectModel('codex', 'task');
  sessions.chatModelSelected();
  assert.equal(drafts.send(), false);
  sessions.updateCodex({ model: work, entries: [], historyRevision: 0 });
  assert.equal(drafts.send(), true);
  assert.equal(messages.at(-1).type, 'codexSend');
  assert.equal(messages.at(-1).modelId, work.id);
});

test('Guide sends the shared milestone and selected effort during a check, once', async () => {
  const { sessions, composer, drafts, messages } = fixture();
  sessions.selectEffort('low');
  composer.edit('Next step');
  drafts.updateWorkflow({ active: true, workflow: { stage: 'approval', plan: { pending: ['Run tests'] } } });
  const check = composer.checkDraft();
  assert.equal(messages.at(-1).draft, drafts.milestone);
  assert.equal(drafts.send(), true);
  assert.equal(drafts.send(), false);
  const sent = messages.at(-1);
  assert.deepEqual(sent, {
    type: 'chatSend', draft: 'Next step\n\nCurrent milestone · Run tests',
    effort: 'low', modelId: guide.id, requestId: 2,
  });
  assert.equal(composer.assessmentState, 'checking');
  drafts.acknowledge({ requestId: sent.requestId, accepted: true });
  await check;
  assert.equal(composer.draft, '');
});

test('stale, rejected and delayed acknowledgements preserve unrelated state', () => {
  const { sessions, composer, drafts, handover, messages } = fixture();
  sessions.updateChat({ tasks: [{ id: 'one' }, { id: 'two' }], entries: [] });
  composer.edit('Fix it');
  assert.equal(drafts.linkCorrection('unknown'), false);
  assert.ok(drafts.linkCorrection('one'));
  handover.attachment = { id: 'original' };
  drafts.send();
  const first = messages.at(-1);
  assert.equal(first.correction, 'one');
  assert.equal(first.attachmentId, 'original');
  assert.ok(drafts.acknowledge({ requestId: first.requestId, accepted: false }));
  assert.equal(handover.attachment?.id, 'original');
  drafts.send();
  const retry = messages.at(-1);
  assert.equal(drafts.acknowledge({ requestId: first.requestId, accepted: true }), false);
  assert.equal(composer.pendingSubmission?.requestId, retry.requestId);
  composer.edit('Next draft');
  sessions.selectEffort('high');
  drafts.linkCorrection('two');
  handover.attachment = { id: 'replacement' };
  assert.ok(drafts.acknowledge({ requestId: retry.requestId, accepted: true }));
  drafts.send();
  const next = messages.at(-1);
  assert.equal(next.draft, 'Next draft');
  assert.equal(next.effort, 'high');
  assert.equal(next.correction, 'two');
  assert.equal(next.attachmentId, 'replacement');
  drafts.acknowledge({ requestId: next.requestId, accepted: true });
  assert.equal(handover.attachment, undefined);
});
