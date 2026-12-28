import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessDraft } from '../media/assessment/assessment.mjs';
import { Composer } from '../media/composer/composer.mjs';

const model = { efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' };
const rename = 'Rename the Retry button to Try again in the failed-job dialog.';
const diagnose = 'Find out why queue jobs sometimes run twice after a worker restarts.';
const recommendHigh = assessDraft({ draft: diagnose, mode: 'codex', model });

test('recognises the sample requests and respects available efforts', () => {
  assert.equal(assessDraft({ draft: rename, mode: 'codex', model })?.effort, 'low');
  assert.equal(recommendHigh?.effort, 'high');
  assert.match(assessDraft({ draft: 'Improve the queue worker.', mode: 'codex', model })?.question ?? '', /reliability/);
  assert.equal(assessDraft({
    draft: 'Compare two ways to explain this concept to a beginner.',
    mode: 'chat',
    model,
  })?.effort, 'medium');
  assert.match(assessDraft({ draft: rename, mode: 'chat', model })?.work ?? '', /proposal for review/);
  assert.equal(assessDraft({ draft: 'Find out', mode: 'codex', model }), null);
  assert.equal(assessDraft({
    draft: diagnose,
    mode: 'codex',
    model: { efforts: ['low'], defaultEffort: 'low' },
  }), null);
});

test('Chat assesses starter drafts, focused questions and decisions using Chat effort options', () => {
  const draft = 'Help me draft a short project update that covers progress, blockers and next steps.';
  const decision = 'Compare these plans and recommend one given the deadline and budget.';
  assert.equal(assessDraft({ draft, mode: 'chat', model })?.effort, 'low');
  assert.equal(assessDraft({ draft, mode: 'codex', model }), null);
  assert.equal(assessDraft({ draft: 'Define caching.', mode: 'chat', model })?.effort, 'low');
  assert.match(assessDraft({ draft: 'Help me write an email.', mode: 'chat', model })?.question ?? '', /who will read it/);
  assert.equal(assessDraft({ draft: decision, mode: 'chat', model })?.effort, 'high');
  assert.equal(assessDraft({
    draft: decision,
    mode: 'chat',
    model: { efforts: ['low', 'medium'] },
  })?.responseLength, 'balanced');
  assert.equal(assessDraft({ draft: 'Could you help me', mode: 'chat', model }), null);
});

test('Guide length rules account for the answer format independently of effort', () => {
  const cases = [
    ['Define caching.', 'concise', 'low'],
    ['Summarise the conflicting findings briefly.', 'concise', 'high'],
    ['Explain how caching reduces latency.', 'balanced', 'medium'],
    ['Explain how caching reduces latency with a worked example.', 'detailed', 'medium'],
  ];
  for (const [draft, length, effort] of cases) {
    const advice = assessDraft({draft, mode:'chat', model});
    assert.equal(advice?.responseLength, length);
    assert.equal(advice?.effort, effort);
    assert.equal(assessDraft({draft, mode:'codex', model})?.responseLength, undefined);
  }
  const draft = 'Define caching.';
  const replyOnly = assessDraft({draft, mode:'chat', model:{efforts:[]}});
  assert.equal(replyOnly?.responseLength, 'concise');
  assert.equal(replyOnly?.effort, undefined);
});

test('local Codex checks explain the work behind different kinds of requests', () => {
  /** @type {[string, string, RegExp][]} */
  const cases = [
    ['Could you please rename the Retry button to Try again?', 'low', /text/],
    ['Fix the typo in README.md.', 'low', /text/],
    ['Where is the sidebar registered?', 'low', /symbol/],
    ['Explain how this repository is organised and where the main entry points are.', 'medium', /entry points/],
    ['Add regression tests for the error dialog.', 'medium', /assertions|edge cases/],
    ['Each new VS Code window forgets my settings.', 'medium', /storage/],
    ['Improve the worker so it retries safely.', 'medium', /verify/],
    ['Assess the readiness of this project for release on the Marketplace.', 'high', /packaging/],
    ['How do I test the release locally?', 'medium', /install/],
    ['Please make sure the version number gets bumped appropriately.', 'medium', /metadata/],
    ['Migrate existing records to the new schema without losing data.', 'high', /recovery/],
    ['Reduce latency by tracing the slow path.', 'high', /baseline/],
    ['Fix the tests that fail only in CI.', 'high', /trace/i],
  ];
  for (const [draft, effort, work] of cases) {
    const result = assessDraft({ draft, mode: 'codex', model });
    assert.equal(result?.effort, effort, draft);
    assert.match(result?.work ?? '', work);
    assert.ok(result.reason && result.purpose);
  }
});

test('local checks consider harder follow-on work before filtering by supported efforts', () => {
  const draft = 'Rename the button to Retry and investigate a flaky test.';
  const result = assessDraft({ draft, mode: 'codex', model });
  assert.ok(result);
  assert.equal(result.effort, 'high');
  assert.match(result?.purpose ?? '', /intermittent/);
  assert.equal(assessDraft({ draft, mode: 'codex', model: { efforts: ['low', 'medium'] } }), null);
  assert.equal(assessDraft({ draft: 'Add a new', mode: 'codex', model }), null);
  assert.match(assessDraft({ draft: 'Improve the sidebar.', mode: 'codex', model })?.question ?? '', /layout/);
  assert.match(assessDraft({ draft: 'And can we “beef up” the quality of local mode?', mode: 'codex', model })?.question ?? '', /example/);
});

test('local Chat distinguishes editing, brainstorming, planning and synthesis', () => {
  for (const [draft, effort] of [
    ['Rewrite this paragraph in plain English.', 'low'],
    ['Summarise these notes in three bullets.', 'low'],
    ['Brainstorm five names for a developer tool.', 'medium'],
    ['Explain how a cache works to a beginner.', 'medium'],
    ['Create a rollout plan given the budget and deadline.', 'high'],
    ['Summarise the conflicting reports and reconcile their evidence.', 'high'],
  ]) {
    assert.equal(assessDraft({ draft, mode: 'chat', model })?.effort, effort, draft);
  }
});

test('local Work advice distinguishes verification, read-only tracing and combined changes', () => {
  const check = draft => assessDraft({ draft, mode: 'codex', model });
  const copy = 'In media/view.mjs, change “Local rules found no suggestion.” to “Local rules have no suggestion.”';
  assert.equal(check(copy + ' Keep the rest of the message and behaviour intact. Run node --test test/sidebar-models.test.mjs.')?.effort, 'low');

  const tests = check('Run node --test test/composer.test.mjs and report the counts. Do not edit files or investigate failures.');
  assert.equal(tests?.effort, 'low');
  assert.match(tests?.work ?? '', /run the requested tests/i);

  const trace = check('Trace how AssessmentController.receive handles a mismatched checkId. Cite the guard and explain what happens. Leave files untouched.');
  assert.match(trace?.work ?? '', /inspect the relevant code.*cite/i);

  const combined = check(copy + ' Then investigate why Apple Effort Check sometimes asks about a rewrite for unrelated drafts.');
  assert.equal(combined?.effort, 'high');
  assert.match(combined?.work ?? '', /update it.*trace the relevant code paths/i);
});

function delayedAssessment(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = [];
  const composer = new Composer({
    mode: 'codex',
    model,
    assess: (context, signal) => new Promise(resolve => pending.push({ resolve, signal })),
    onChange() {},
    delay: 450,
  });
  return { composer, pending };
}

test('ignores pending results after draft, model and mode changes', async t => {
  const { composer, pending } = delayedAssessment(t);
  composer.edit(diagnose);
  t.mock.timers.tick(449);
  assert.equal(pending.length, 0);
  t.mock.timers.tick(1);
  const previous = pending.shift();
  composer.edit(rename);
  assert.equal(previous.signal.aborted, true);
  previous.resolve(recommendHigh);
  await Promise.resolve();
  assert.equal(composer.advice, null);

  t.mock.timers.tick(450);
  const nextModel = { efforts: ['medium', 'high'], defaultEffort: 'medium' };
  composer.select('low');
  composer.setContext('codex', nextModel);
  pending.shift().resolve(recommendHigh);
  await Promise.resolve();
  assert.equal(composer.advice, null);
  assert.equal(composer.effort, 'medium');

  t.mock.timers.tick(450);
  composer.setContext('chat', nextModel);
  pending.shift().resolve(recommendHigh);
  await Promise.resolve();
  assert.equal(composer.advice, null);
  assert.equal(composer.apply(recommendHigh), false);
  composer.edit('');
});

test('submits the selected effort while advice is pending and applies only current advice', async t => {
  const { composer, pending } = delayedAssessment(t);
  composer.edit(diagnose);
  composer.select('low');
  t.mock.timers.tick(450);
  const first = composer.prepareSubmission(1);
  assert.ok(first);
  composer.finishSubmission(true);
  assert.deepEqual(first.turn, { mode: 'codex', draft: diagnose, effort: 'low' });
  pending.shift().resolve(recommendHigh);
  await Promise.resolve();
  assert.equal(composer.draft, '');
  assert.equal(composer.advice, null);

  composer.edit(diagnose);
  t.mock.timers.tick(450);
  pending.shift().resolve(recommendHigh);
  await Promise.resolve();
  assert.equal(composer.effort, 'low');
  assert.equal(composer.apply(composer.advice), true);
  assert.equal(composer.effort, 'high');
  const second = composer.prepareSubmission(2);
  assert.ok(second);
  composer.finishSubmission(true);
  assert.equal(second.turn.effort, 'high');
  assert.equal(composer.effort, 'low');
});

test('on-demand assessment waits for a check and cancels on edits or trigger changes', async t => {
  const { composer, pending } = delayedAssessment(t);
  composer.edit(diagnose);
  composer.configureAssessment('manual');
  t.mock.timers.tick(1000);
  assert.equal(pending.length, 0);
  const check = composer.checkDraft();
  assert.equal(composer.assessmentState, 'checking');
  await composer.checkDraft();
  assert.equal(pending.length, 1);

  const first = pending.shift();
  composer.edit(rename);
  assert.equal(first.signal.aborted, true);
  first.resolve(recommendHigh);
  await check;
  const currentAdvice = () => composer.advice;
  assert.equal(currentAdvice(), null);
  assert.equal(composer.assessmentState, 'idle');
  t.mock.timers.tick(1000);
  assert.equal(pending.length, 0);

  const secondCheck = composer.checkDraft();
  const second = pending.shift();
  const revision = composer.revision;
  composer.configureAssessment('automatic');
  assert.equal(composer.revision, revision);
  assert.equal(second.signal.aborted, true);
  second.resolve(null);
  await secondCheck;
  t.mock.timers.tick(450);
  pending.shift().resolve(assessDraft({ draft: rename, mode: 'codex', model }));
  await Promise.resolve();
  assert.equal(currentAdvice()?.effort, 'low');
  assert.equal(composer.effort, 'medium');
});

test('a late acceptance preserves a suggestion applied to the next draft', async () => {
  const composer = new Composer({ mode: 'codex', model, assess: assessDraft, onChange() {}, trigger: 'manual' });
  composer.edit(rename);
  const first = composer.prepareSubmission(1);
  composer.edit(diagnose);
  await composer.checkDraft();
  composer.apply(composer.advice);
  assert.ok(first);
  composer.finishSubmission(true);
  assert.equal(composer.draft, diagnose);
  assert.equal(composer.effort, 'high');
  assert.equal(composer.preferredEffort, 'medium');
});

test('local checks use a single attached task for a short follow-up without sending the brief', async () => {
  const { AssessmentController } = await import('../media/assessment/assessment-controller.mjs');
  const sent = [];
  const checks = new AssessmentController(message => sent.push(message));
  const assess = (draft, text, format = 'brief') => checks.assess({ draft, mode: 'codex', model },
    new AbortController().signal, 'manual', false, { format, text, source: 'chat' });
  assert.equal((await assess('Go ahead', rename)).effort, 'low');
  assert.equal(checks.result.contextSource, 'chat');
  assert.equal((await assess('Implement it.', diagnose)).effort, 'high');
  assert.equal(assess('Go ahead', rename + '\n' + diagnose), null);
  assert.equal(assess('Go ahead', rename, 'original'), null);
  assert.equal((await assess(diagnose, rename)).effort, 'high');
  assert.ok(sent.every(m => m.type === 'assessmentLocal' && !m.text && !m.draft));
});

test('local advice distinguishes direct questions, verification and competing event orders', () => {
  const assess = (draft, mode = 'codex') => assessDraft({draft, mode, model});
  assert.equal(assess('In this workspace, does closing the panel cancel the check?', 'chat')?.effort, 'low');
  assert.equal(assess('Test that a rejected upload restores the previous selection.')?.effort, 'medium');
  assert.equal(assess('Exercise two concurrent requests. Verify that out-of-order replies preserve the final selection.')?.effort, 'high');
  assert.equal(assess('Construct a timeline for two overlapping submissions and derive the invariants.', 'chat')?.effort, 'high');
  assert.ok(assess('Improve the Effort Check model picker.')?.question);
  assert.equal(assess('Test that'), null);
});
