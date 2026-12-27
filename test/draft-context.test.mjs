import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessmentInputs, draftContext } from '../media/composer/draft-context.mjs';
import { assessDraft } from '../media/assessment/assessment.mjs';

test('assessment uses the active history, Guide permissions and correction hint independently of Send', () => {
  const phrase = 'Please proceed to the next step';
  const model = { id: 'model' };
  const chat = { access: { web: true }, entries: [
    { status: 'completed', reply: 'Guide' }, { status: 'failed', reply: 'Partial' },
  ] };
  const codex = { entries: [{ status: 'completed', reply: 'Work' }] };
  const context = draftContext(phrase);
  const guide = assessmentInputs(context, { mode: 'chat', model }, chat, codex, true);
  assert.deepEqual(guide, { mode: 'chat', model, draft: phrase, access: chat.access,
    history: [{ assistant: 'Guide' }], correction: true });
  const work = assessmentInputs(context, { mode: 'codex', model }, chat, codex, false);
  assert.deepEqual(work.history, [{ assistant: 'Work' }]);
  assert.equal(work.access, undefined);
  const attached = draftContext(phrase, { id: 'reviewed' });
  const check = assessmentInputs(attached, { mode: 'chat', model }, chat, codex, false);
  assert.deepEqual(check.history, []);
  assert.equal(check.draft, phrase);
  assert.deepEqual(attached.submission, { draft: phrase, attachmentId: 'reviewed' });
});

test('local rules can assess a short follow-up using a completed reply from an earlier Work thread', () => {
  const model = {efforts:['low','medium','high']};
  const chat = {streamId:'shared', entries:[
    {status:'completed',reply:'Run the existing tests.',startedAt:1},
  ]};
  const codex = {streamId:'shared',entries:[{status:'inProgress',reply:'Checking'}],earlierWork:[
    {startedAt:2,entry:{status:'completed',reply:'Investigate the intermittent job failure.'}},
    {startedAt:3,entry:{status:'completed',reply:'Reviewed result for Work only.',taskId:'reviewed'}},
  ]};
  const guide = assessmentInputs(draftContext('Proceed!'), {mode:'chat',model}, chat, codex, false);
  assert.deepEqual(guide.history, [{assistant:'Investigate the intermittent job failure.'}]);
  const work = assessmentInputs(draftContext('Proceed!'), {mode:'codex',model}, chat, {
    ...codex, earlierWork:codex.earlierWork.slice(0,1),
  }, false);
  assert.equal(assessDraft({...work,model})?.effort,'high');
  const unrelated = assessmentInputs(draftContext('Proceed!'), {mode:'chat',model}, chat, {...codex,streamId:'other'}, false);
  assert.deepEqual(unrelated.history, [{assistant:'Run the existing tests.'}]);
});
