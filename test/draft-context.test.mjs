import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessmentInputs, draftContext } from '../media/composer/draft-context.mjs';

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
