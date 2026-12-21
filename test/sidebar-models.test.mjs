import { byId as element } from '../media/sidebar.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

async function openSidebar(t, preferences = {}, saved = {}) {
  const html = await readFile(new URL('../media/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html);
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const messages = [];
  Object.assign(globalThis, {
    window,
    document: window.document,
    Option: window.Option,
    acquireVsCodeApi: () => ({
      getState: () => ({ mode: 'chat', ...saved }),
      setState() {},
      postMessage: message => messages.push(message),
    }),
  });
  t.after(() => {
    window.close();
    for (const key of ['window', 'document', 'Option', 'acquireVsCodeApi']) delete globalThis[key];
  });
  await import('../media/view.mjs?test=' + encodeURIComponent(t.name));

  const astra = { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' };
  const sol = { ...astra, id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' };
  const mini = { id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', efforts: ['low'], defaultEffort: 'low' };
  const state = {
    type: 'assessmentState', enabled: true, modelOptions: [astra, sol, mini],
    automaticModel: mini.name, modelPreference: astra.id, modelId: astra.id, model: astra.name, chatModel: astra,
  };
  const receive = data => {
    if (data.type === 'assessmentResult') {
      const request = messages.find(m => m.type === 'assessmentRequest' && m.requestId === data.requestId);
      data = { checkId: request?.checkId, ...data };
    }
    window.dispatchEvent(new window.MessageEvent('message', { data }));
  };
  const change = (node, value) => {
    node.value = value;
    node.dispatchEvent(new window.Event('change'));
  };
  assert.ok(messages.some(message => message.type === 'composerSync'));
  receive({ type: 'composerPreferences', preferences });
  receive({ ...state });
  const edit = value => {
    element('draft').value = value;
    element('draft').dispatchEvent(new window.Event('input'));
  };
  return { messages, receive, element, change, edit, astra, sol, mini, state };
}

test('Work applies a model and effort together for one draft and ignores withdrawn advice', async t => {
  const {messages, receive, element, edit, astra, mini} = await openSidebar(t, {selection:'manual'});
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  const work = {type:'codexState', model:astra, candidateModels:[astra, mini], modelOptions:[astra, mini], entries:[]};
  receive(work);
  const check = () => {
    element('effort-check').click();
    return messages.at(-1);
  };
  const answer = request => receive({type:'assessmentResult', requestId:request.requestId, result:{advice:{
    effort:'low', modelId:mini.id, purpose:'Change copy.', work:'Edit a label.', reason:'A short edit fits.'
  }}});
  edit('Rename the Retry button to Try again in the failed-job dialog.');
  const pending = check();
  element('send').click();
  const beforeApply = messages.at(-1);
  assert.equal(beforeApply.type,'codexSend');
  assert.equal(beforeApply.modelId,astra.id);
  assert.equal(beforeApply.effort,'medium');
  receive({type:'submission', requestId:beforeApply.requestId, accepted:false});
  receive({...work,candidateModels:[astra]});
  answer(pending);
  assert.equal(element('effort-check').textContent,'Check draft');
  receive(work);
  answer(check());
  await new Promise(resolve => setImmediate(resolve));
  element('effort-check').click();
  assert.equal(element('apply-effort').textContent,'Use ' + mini.name + ' · Low');
  element('apply-effort').click();
  assert.equal(element('effort').value,'low');
  assert.match(element('route-label').textContent,/GPT-5.4 mini/);
  const preferences = messages.filter(message => message.type === 'composerPreference');
  assert.equal(preferences.length,0);
  edit('Rename the button and verify the copy.');
  element('send').click();
  const afterApply = messages.at(-1);
  assert.equal(afterApply.modelId,mini.id);
  assert.equal(afterApply.baseModelId,astra.id);
  assert.equal(afterApply.effort,'low');
  receive({type:'submission', requestId:afterApply.requestId, accepted:false, modelChanged:true});
  assert.match(element('draft').value,/verify the copy/);
  assert.equal(element('effort').value,'low');
  element('send').click();
  receive({type:'submission', requestId:messages.at(-1).requestId, accepted:true});
  assert.equal(element('draft').value,'');
  assert.equal(element('effort').value,'medium');
});

test('Guide and reviewed Work apply pairs within their own draft and destination', async t => {
  const {messages,receive,element,edit,astra,sol,mini} = await openSidebar(t);
  const check = async (button, target) => {
    element(button).click();
    const request = messages.at(-1);
    assert.equal(request.type,'assessmentRequest');
    receive({type:'assessmentResult', requestId:request.requestId, result:{
      requestedModel:astra, responseModel:astra.id, advice:{modelId:target.id,effort:'low'}
    }});
    await new Promise(resolve => setImmediate(resolve));
    return request;
  };
  edit('Explain why the same job could run twice.');
  await check('effort-check',mini);
  element('effort-check').click();
  element('apply-effort').click();
  receive({type:'taskPreview',id:'work',attachment:{id:'brief',text:'Approved context'},model:sol,
    candidateModels:[sol,astra],draft:'Check the queue worker.',cwd:'/repo',destination:'Existing',threadId:'work-thread'});
  const taskCheck = await check('task-check',astra);
  assert.equal(taskCheck.mode,'codex');
  assert.equal(taskCheck.attachmentId,'brief');
  element('task-apply').click();
  assert.match(element('task-target').textContent,/GPT-6.3 Astra/);
  element('task-run').click();
  assert.equal(messages.at(-1).modelId,astra.id);
  assert.equal(messages.at(-1).effort,'low');
  assert.equal(element('draft').value,'Explain why the same job could run twice.');
  receive({type:'taskAccepted'});
  element('send').click();
  assert.equal(messages.at(-1).type,'chatSend');
  assert.equal(messages.at(-1).modelId,mini.id);
  assert.equal(messages.at(-1).baseModelId,astra.id);
});

test('profile settings override older sidebar state and keep Codex model preferences separate', async t => {
  const { element, messages, change, receive, sol, astra, mini, state } = await openSidebar(t, {
    selection: 'manual', chat: 'high', 'codex.gpt-6.2-sol': 'low', localTrigger: 'manual',
  }, { selections: { chat: 'low' }, effortSelection: 'recommendations', assessmentTriggers: { chatgpt: 'automatic' } });
  const effort = element('effort');
  assert.equal(effort.hidden, false);
  assert.equal(effort.value, 'high');
  assert.equal(/** @type {HTMLInputElement} */ (document.querySelector('[name="assessment-trigger"]:checked')).value, 'automatic');
  assert.deepEqual(messages.filter(m => m.type === 'composerPreference'), [
    { type: 'composerPreference', key: 'chatgptTrigger', value: 'automatic' },
  ]);
  receive({ ...state, enabled: false });
  assert.equal(/** @type {HTMLInputElement} */ (document.querySelector('[name="assessment-trigger"]:checked')).value, 'manual');
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  const switchModel = model => receive({ type: 'codexState', model, entries: [], busy: false });
  switchModel(sol);
  assert.equal(effort.value, 'low');
  switchModel(astra);
  change(effort, 'high');
  assert.deepEqual(messages.at(-1), { type: 'composerPreference', key: 'codex.' + astra.id, value: 'high' });
  switchModel(mini);
  assert.equal(effort.value, mini.defaultEffort);
  switchModel(sol);
  assert.equal(effort.value, 'low');
  switchModel(astra);
  assert.equal(effort.value, 'high');
});

test('late acceptance consumes only the submitted correction and preserves later choices', async t => {
  const { messages, receive, element, edit, change } = await openSidebar(t, { selection: 'manual' });
  receive({ type: 'chatState', entries: [], tasks: [{ id: 'first' }, { id: 'second' }] });
  const link = detail => document.dispatchEvent(new window.CustomEvent('linkCorrection', { detail }));
  const send = () => {
    element('send').click();
    assert.equal(messages.at(-1).type, 'chatSend');
    return messages.at(-1);
  };
  const acknowledge = (turn, accepted = true) => receive({ type: 'submission', requestId: turn.requestId, accepted });

  edit('Fix the first task');
  link('first');
  const first = send();
  assert.equal(first.correction, 'first');
  edit('Fix the second task');
  change(element('effort'), 'high');
  link('second');
  acknowledge(first);
  assert.equal(element('draft').value, 'Fix the second task');
  assert.equal(element('effort').value, 'high');
  const second = send();
  assert.equal(second.correction, 'second');
  acknowledge(second, false);
  const retry = send();
  assert.equal(retry.correction, 'second');
  element('unlink-correction').click();
  link('second');
  acknowledge(retry);
  assert.equal(element('unlink-correction').hidden, false);
  edit('Another correction');
  const last = send();
  assert.equal(last.correction, 'second');
  acknowledge(last);
  assert.equal(element('unlink-correction').hidden, true);
});

test('accepting a send restores preferred effort without clearing the next draft', async t => {
  const { messages, receive, element, edit, astra } = await openSidebar(t);
  edit('Compare these designs.');
  const chip = element('effort-check');
  chip.click();
  const originalCheck = messages.at(-1);
  receive({ type: 'assessmentResult', requestId: messages.at(-1).requestId,
    result: { advice: { effort: 'high' }, requestedModel: astra, responseModel: astra.id } });
  await Promise.resolve();
  chip.click();
  element('apply-effort').click();
  assert.equal(messages.some(message => message.type === 'composerPreference'), false);
  element('send').click();
  const sent = messages.at(-1);
  assert.equal(sent.type, 'chatSend');
  assert.equal(sent.effort, 'high');
  assert.equal(sent.checkId, originalCheck.checkId);
  receive({ type: 'submission', accepted: false, requestId: sent.requestId });
  assert.equal(element('draft').value, sent.draft);
  assert.equal(element('effort').value, 'high');
  element('send').click();
  const retry = messages.at(-1);
  edit('Next draft');
  chip.click();
  const check = messages.at(-1);
  receive({ type: 'submission', accepted: true, requestId: retry.requestId });
  assert.equal(element('draft').value, 'Next draft');
  assert.equal(element('effort').value, 'medium');
  assert.equal(chip.textContent, 'Checking…');
  assert.equal(messages.at(-1), check);
  element('send').click();
  assert.equal(messages.at(-1).effort, 'medium');
  assert.equal(messages.at(-1).checkId, undefined);
  receive({ type: 'submission', accepted: true, requestId: messages.at(-1).requestId });
  assert.equal(element('draft').value, '');
  assert.equal(messages.at(-1).type, 'assessmentCancel');
});

test('on-demand local rules explain an unrated draft until it changes', async t => {
  const { messages, receive, element, edit, state } = await openSidebar(t, { localTrigger: 'manual' });
  receive({ ...state, enabled: false });
  const chip = element('effort-check');
  const status = element('effort-check-status');
  edit('Go ahead');
  chip.focus();
  chip.click();
  await Promise.resolve();
  assert.equal(messages.at(-1).outcome, 'no-suggestion');
  assert.equal(status.classList.contains('visually-hidden'), false);
  assert.match(status.textContent, /Local rules.*current effort/);
  assert.equal(chip.hidden, true);
  assert.equal(document.activeElement, element('draft'));
  assert.equal(element('send').disabled, false);
  edit('Compare the options.');
  assert.equal(status.textContent, '');
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  await Promise.resolve();
  assert.equal(messages.at(-1).outcome, 'recommendation');
});

test('oversized ChatGPT checks explain the limit and leave Send available', async t => {
  const { messages, element, edit } = await openSidebar(t);
  const chip = element('effort-check');
  const status = element('effort-check-status');
  edit('x'.repeat(32001));
  chip.click();
  await Promise.resolve();
  assert.ok(!messages.some(message => message.type === 'assessmentRequest'));
  assert.match(status.textContent, /32,000/);
  assert.equal(status.classList.contains('visually-hidden'), false);
  assert.equal(chip.hidden, true);
  assert.equal(element('send').disabled, false);
  edit('x'.repeat(32000));
  assert.equal(status.textContent, '');
  assert.equal(chip.hidden, false);
  chip.click();
  assert.equal(messages.at(-1).type, 'assessmentRequest');
  edit('');
});

test('Apple checks require host support, use separate timing and cancel on returning to rules', async t => {
  const { messages, receive, element, edit, state } = await openSidebar(t);
  const rules = { ...state, enabled: false, appleSupported: true };
  const button = element('choose-apple');
  receive({ ...rules, appleSupported: false });
  assert.equal(button.hidden, true);
  receive(rules);
  assert.equal(button.hidden, false);
  button.click();
  assert.deepEqual(messages.at(-1), { type: 'chooseApple' });
  const model = 'Apple Foundation Models';
  receive({ ...rules, enabled: true, localProvider: 'apple', model, modelId: model });
  assert.equal(element('assessment-usage').hidden, true);
  assert.equal(element('assessment-model-field').hidden, true);
  edit('Find out why tests sometimes fail.');
  const chip = element('effort-check');
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  const request = messages.at(-1);
  assert.equal(request.localProvider, 'apple');
  assert.equal(request.localModel, model);
  element('assessment-toggle').click();
  assert.equal(messages.at(-1).type, 'assessmentDisable');
  receive(rules);
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: request.requestId, checkId: request.checkId });
  edit('');
});

test('Ollama starts on demand and discards pending advice when the local model changes', async t => {
  const { messages, receive, element, edit, state, astra } = await openSidebar(t);
  receive({ ...state, enabled: false });
  element('choose-ollama').click();
  assert.equal(messages.at(-1).type, 'chooseOllama');
  const local = { ...state, localProvider: 'ollama', model: 'small', modelId: 'small' };
  receive(local);
  assert.equal(element('assessment-usage').hidden, true);
  assert.equal(element('chat-model').value, astra.id);
  edit('Compare the options.');
  const chip = element('effort-check');
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  const request = messages.at(-1);
  assert.equal(request.localProvider, 'ollama');
  assert.equal(request.localModel, 'small');
  receive({ ...local, model: 'other', modelId: 'other' });
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: request.requestId, checkId: request.checkId });
  receive({ type: 'assessmentResult', requestId: request.requestId, result: { advice: { effort: 'high' } } });
  await Promise.resolve();
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  element('send').click();
  assert.equal(messages.at(-1).type, 'chatSend');
  assert.equal(messages.at(-1).effort, 'medium');
  receive({ ...state, enabled: false });
  edit('');
});

test('automatic rules can assess drafts over the model check size limit', async t => {
  const { messages, element, edit, receive, state } = await openSidebar(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="assessment-trigger"][value="automatic"]')).click();
  edit('Compare the implementation options ' + 'x'.repeat(32001));
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.match(element('effort-check-status').textContent, /32,000/);
  assert.ok(!messages.some(message => message.type === 'assessmentRequest'));
  receive({ ...state, enabled: false });
  t.mock.timers.tick(450);
  await Promise.resolve();
  assert.equal(messages.at(-1).type, 'assessmentLocal');
  assert.equal(messages.at(-1).outcome, 'recommendation');
  assert.equal(element('effort-check-status').textContent, '');
});

test('the sidebar independently switches Chat replies and Effort Check models', async t => {
  const { messages, receive, element, change, astra, sol, mini, state } = await openSidebar(t);
  const checker = element('assessment-model');
  const replyModel = element('chat-model');
  assert.match(checker.labels[0].textContent, /Effort Check model/);
  assert.match(replyModel.labels[0].textContent, /Guide reply model/);
  assert.equal(replyModel.value, astra.id);
  assert.equal(checker.value, astra.id);
  assert.equal(element('assessment-source').textContent, 'Effort Check · GPT-6.3 Astra');
  assert.equal(element('effort').hidden, true);
  change(element('effort-selection'), 'manual');
  assert.equal(element('effort').hidden, false);
  change(element('effort-selection'), 'recommendations');
  assert.equal(element('effort').hidden, true);
  element('conversation-history').click();
  assert.deepEqual(messages.at(-1), { type: 'conversationHistory', mode: 'chat' });
  const draft = element('draft');
  draft.value = 'Suggest a way to compare the options.';
  draft.dispatchEvent(new window.Event('input'));
  const chip = element('effort-check');
  chip.click();
  const previous = messages.at(-1);
  assert.equal(previous.type, 'assessmentRequest');
  assert.equal(chip.textContent, 'Checking…');

  change(checker, sol.id);
  assert.ok(messages.some(message => message.type === 'assessmentCancel' && message.requestId === previous.requestId));
  assert.deepEqual(messages.at(-1), { type: 'assessmentModel', id: sol.id });
  const switched = { ...state, modelPreference: sol.id, modelId: sol.id, model: sol.name };
  receive({ ...switched });
  assert.equal(checker.value, sol.id);
  assert.equal(replyModel.value, astra.id);
  assert.equal(element('assessment-source').textContent, 'Effort Check · GPT-6.2 Sol');
  const advice = { effort: 'low', purpose: 'Compare options.', work: 'Identify the criteria.', reason: 'The scope is small.' };
  receive({ type: 'assessmentResult', requestId: previous.requestId,
    result: { advice, requestedModel: astra, responseModel: astra.id } });
  assert.equal(chip.textContent, 'Check draft');
  assert.equal(element('assessment-model-used').textContent, '');

  chip.click();
  const { requestId: beforeCompletion, checkId } = messages.at(-1);
  receive({ type: 'chatState', historyRevision: 0, busy: true, entries: [] });
  assert.equal(chip.textContent, 'Checking…');
  assert.equal(messages.at(-1).requestId, beforeCompletion);
  receive({ type: 'chatState', historyRevision: 1, busy: false, entries: [] });
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: beforeCompletion, checkId });
  receive({ type: 'assessmentResult', requestId: beforeCompletion,
    result: { advice, requestedModel: sol, responseModel: sol.id, contextTurns: 0 } });
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  receive({ type: 'assessmentResult', requestId: messages.at(-1).requestId,
    result: { advice, requestedModel: sol, responseModel: sol.id, contextTurns: 1 } });
  await Promise.resolve();
  assert.equal(chip.textContent, 'Suggest Low');
  chip.click();
  assert.equal(element('effort-model-used').textContent, 'Checked by GPT-6.2 Sol · 1 recent turn');

  change(replyModel, mini.id);
  assert.deepEqual(messages.at(-1), { type: 'chatModel', id: mini.id });
  receive({ ...switched, chatModel: mini });
  receive({ type: 'chatModelSelected' });
  assert.equal(replyModel.value, mini.id);
  assert.equal(checker.value, sol.id);
  assert.equal(element('effort-details').hidden, true);
  assert.deepEqual([...element('effort').options].map(option => option.value), ['low']);
  assert.equal(chip.textContent, 'Check draft');

  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  receive({ type: 'codexState', model: sol, entries: [], loading: false, error: '', busy: false });
  assert.equal(element('codex-notice').textContent, 'Codex task model · GPT-6.2 Sol');
  change(checker, astra.id);
  receive({ ...state, chatModel: mini });
  assert.equal(element('assessment-source').textContent, 'Effort Check · GPT-6.3 Astra');
  assert.equal(element('codex-notice').textContent, 'Codex task model · GPT-6.2 Sol');

  draft.value = 'Improv the worker.';
  draft.dispatchEvent(new window.Event('input'));
  chip.click();
  receive({ type: 'assessmentResult', requestId: messages.at(-1).requestId, result: {
    advice: { question: 'Which outcome should take priority?' },
    requestedModel: astra, responseModel: astra.id, contextTurns: 0,
  } });
  await Promise.resolve();
  assert.equal(chip.textContent, 'Clarify goal');
  chip.click();
  assert.equal(element('effort-clarify-next').textContent, 'Edit your draft, then select Check draft again.');
  draft.value = 'Improve the worker so it retries safely.';
  draft.dispatchEvent(new window.Event('input'));
  assert.equal(element('effort-details').hidden, true);
  assert.equal(chip.textContent, 'Check draft');
  assert.equal(element('effort').value, 'medium');

  t.mock.timers.enable({ apis: ['setTimeout'] });
  chip.click();
  const revised = messages.at(-1);
  assert.equal(revised.draft, draft.value);
  t.mock.timers.tick(50000);
  await Promise.resolve();
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: revised.requestId, checkId: revised.checkId, reason: 'timeout' });
  assert.equal(chip.textContent, 'Check again');
  assert.equal(element('effort-check-status').textContent, 'The check timed out. You can check again.');
  assert.equal(element('send').disabled, false);

  chip.click();
  receive({ type: 'assessmentResult', requestId: messages.at(-1).requestId, result: {
    advice, requestedModel: astra, responseModel: astra.id, contextTurns: 0,
  } });
  await Promise.resolve();
  assert.equal(chip.textContent, 'Suggest Low');
  assert.equal(element('effort').value, 'medium');

  const fallback = { ...mini, unavailableModel: sol.id };
  const failed = {
    draft: 'Build the first playable match.', effort: 'high', status: 'failed',
    error: 'This task model is unavailable for your Codex account.',
  };
  receive({ type: 'codexState', model: fallback, entries: [failed], loading: false, error: '', busy: false });
  assert.equal(element('codex-notice').textContent, 'Codex task model · GPT-5.4 mini (gpt-6.2-sol unavailable)');
  assert.deepEqual([...element('effort').options].map(option => option.value), ['low']);
  assert.equal(chip.textContent, 'Check draft');
  const restore = /** @type {HTMLButtonElement} */ (document.querySelector('.restore-draft'));
  assert.equal(restore.hidden, false);
  assert.equal(restore.disabled, true);
  draft.value = '';
  draft.dispatchEvent(new window.Event('input'));
  assert.equal(restore.disabled, false);
  restore.click();
  assert.equal(draft.value, failed.draft);
  assert.equal(document.activeElement, draft);
  assert.ok(!messages.some(message => message.type === 'codexSend'));
  receive({ type: 'codexState', model: fallback, entries: [failed], busy: true,
    taskStatus: 'OpenAI servers are busy. Codex will retry automatically.' });
  assert.equal(element('codex-task-status').hidden, false);
  assert.match(element('codex-task-status').textContent, /retry automatically/);
  receive({ type: 'codexState', model: fallback, entries: [failed], busy: false });
  assert.equal(element('codex-task-status').hidden, true);
});

test('Codex picker invalidates pending checks, updates effort and leaves both ChatGPT pickers alone', async t => {
  const { messages, element, edit, receive, change, astra, sol, mini } = await openSidebar(t);
  const picker = element('codex-model');
  assert.equal(element('codex-status').hidden, true);
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  const state = {
    type: 'codexState', model: sol, automaticModel: sol.name, modelPreference: '',
    modelOptions: [sol, mini], entries: [], busy: false, historyRevision: 0,
  };
  receive({ ...state });
  assert.equal(element('codex-model-field').hidden, false);
  assert.equal(picker.options[0].textContent, 'Automatic (' + sol.name + ')');
  assert.equal(picker.value, '');
  edit('Find out why jobs sometimes run twice.');
  const chip = element('effort-check');
  chip.click();
  const check = messages.at(-1);
  change(picker, mini.id);
  assert.deepEqual(messages.at(-2), { type: 'assessmentCancel', requestId: check.requestId, checkId: check.checkId });
  assert.deepEqual(messages.at(-1), { type: 'codexModel', id: mini.id });
  assert.equal(element('send').disabled, true);
  const switched = { ...state, model: mini, modelPreference: mini.id };
  receive({ ...switched });
  receive({ type: 'assessmentResult', requestId: check.requestId, result: { advice: { effort: 'low' } } });
  await Promise.resolve();
  assert.equal(chip.textContent, 'Check draft');
  assert.equal(picker.value, mini.id);
  assert.equal(element('chat-model').value, astra.id);
  assert.equal(element('assessment-model').value, astra.id);
  assert.deepEqual([...element('effort').options].map(o => o.value), ['low']);
  assert.equal(element('draft').value, check.draft);
  chip.click();
  element('send').click();
  const sent = messages.at(-1);
  assert.equal(sent.type, 'codexSend');
  assert.equal(sent.modelId, mini.id);
  assert.equal(sent.effort, 'low');
  assert.equal(picker.disabled, true);
  receive({ type: 'submission', requestId: sent.requestId, accepted: true });
  receive({ ...switched, busy: true });
  assert.equal(picker.disabled, true);
  receive({ ...switched });
  assert.equal(picker.disabled, false);
  change(picker, '');
  assert.deepEqual(messages.at(-1), { type: 'codexModel', id: '' });
  receive({ ...state });
  assert.equal(element('effort').value, sol.defaultEffort);
  receive({ ...state, modelPreference: 'missing' });
  assert.equal(picker.selectedOptions[0].textContent, 'Using ' + sol.name);
  assert.match(element('codex-notice').textContent, /missing unavailable/);
  assert.equal(picker.options[0].disabled, false);
});

test('Guide and Work switch instantly and preserve the draft without transferring context', async t => {
  const { receive, messages, edit, element, astra } = await openSidebar(t);
  const entries = [{ status: 'completed', draft: 'Design', reply: 'A ledger' }];
  receive({ type: 'chatState', entries, busy: false });
  receive({ type: 'codexState', entries, model: astra, busy: false });
  edit('Keep this draft');
  const modes = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[name=mode]'));
  assert.deepEqual(Array.from(modes, m => m.value), ['chat','codex']);
  modes[1].click();
  assert.equal(element('send').getAttribute('aria-label'), 'Send to Codex');
  assert.equal(element('bring').textContent, 'Bring context from Guide');
  modes[0].click();
  assert.equal(element('draft').value, 'Keep this draft');
  assert.equal(element('bring').textContent, 'Bring context from Work');
  assert.ok(!messages.some(m => ['bring','continue','attach'].includes(m.action)));
});

test('handover preview, generation, editing, removal and switching invalidate stale checks', async t => {
  const { messages, receive, element, edit, astra, sol } = await openSidebar(t);
  const panel = element('handover');
  panel.showModal = () => { panel.open = true; };
  panel.close = () => { panel.open = false; panel.dispatchEvent(new window.Event('close')); };
  receive({ type: 'chatState', entries: [{ status: 'completed', draft: 'Design', reply: 'A ledger' }] });
  receive({ type: 'codexState', model: sol, entries: [], busy: false });
  edit('Implement it');
  /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=codex]')).click();
  element('bring').click();
  assert.equal(messages.at(-1).action, 'bring');
  const preview = {
    type: 'handoverPreview', source: 'chat', dest: 'codex', token: 'token',
    options: [{ label: 'Here', value: 'current', position: 1 }],
    items: Array.from({ length: 11 }, (_, index) => ({ index, text: 'User\nDraft ' + index })),
  };
  preview.items[preview.items.length - 1].text += '\n' + 'x'.repeat(300_000);
  receive(preview);
  const count = element('selection-count');
  const warning = element('selection-warning');
  const options = element('handover-options');
  assert.equal(options.open, false);
  assert.equal(element('transfer-summary').textContent, 'Share original messages from 8 exchanges.');
  assert.equal(element('attach-context').textContent, 'Attach and continue');
  assert.match(count.textContent, /300,112 characters · roughly 75,028 tokens/);
  assert.match(warning.textContent, /context window/);
  const format = element('context-format');
  assert.equal(format.value, 'original');
  assert.equal(element('attach-context').disabled, false);
  element('attach-context').click();
  assert.equal(messages.at(-1).action, 'attach');
  assert.equal(messages.at(-1).format, 'original');
  assert.deepEqual(messages.at(-1).indices, [3, 4, 5, 6, 7, 8, 9, 10]);
  receive({ type: 'handoverError', error: 'Try again' });
  assert.equal(element('attach-context').disabled, false);
  assert.equal(options.open, false);
  options.open = true;
  const boxes = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#exchanges input:checked'));
  for (const box of boxes) box.click();
  assert.match(warning.textContent, /Select at least one/);
  assert.equal(element('attach-context').disabled, true);
  boxes[0].click();
  assert.equal(count.textContent, '1 selected · 12 characters · roughly 3 tokens');
  for (const box of Array.from(boxes).slice(1)) box.click();
  format.value = 'brief';
  format.dispatchEvent(new window.Event('change'));
  assert.equal(element('generate-brief').disabled, false);
  assert.equal(/** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#exchanges input:checked')).length, 8);
  assert.equal(element('attach-context').disabled, true);
  assert.equal(messages.at(-1).action, 'attach');
  element('generate-brief').click();
  const generate = messages.at(-1);
  assert.equal(generate.modelId, astra.id);
  assert.deepEqual(generate.indices, [3, 4, 5, 6, 7, 8, 9, 10]);
  receive({ type: 'handoverBrief', token: 'token', requestId: generate.requestId, brief: 'Generated' });
  element('brief').value = 'a'.repeat(8000);
  element('brief').dispatchEvent(new window.Event('input'));
  assert.match(element('brief-count').textContent, /8,000 characters · roughly 2,000 tokens/);
  assert.equal(element('attach-context').disabled, false);
  element('brief').value = 'Edited';
  element('attach-context').click();
  assert.equal(messages.at(-1).brief, 'Edited');
  const attachment = { id: 'approved', source: 'chat', text: 'Edited', format: 'brief' };
  receive({ type: 'handoverAttached', mode: 'codex', attachment });
  assert.equal(element('draft').value, 'Implement it');
  assert.equal(element('attachment').hidden, false);
  assert.ok(!messages.some(m => m.type === 'codexSend'));
  const chip = element('effort-check');
  chip.click();
  const check = messages.at(-1);
  assert.equal(check.attachmentId, 'approved');
  element('review-context').click();
  assert.equal(element('brief').value, 'Edited');
  element('brief').value = 'Corrected';
  element('attach-context').click();
  assert.equal(messages.at(-1).action, 'edit');
  receive({ type: 'handoverAttached', mode: 'codex', attachment: { ...attachment, id: 'corrected' } });
  assert.deepEqual(messages.at(-1), { type: 'assessmentCancel', requestId: check.requestId, checkId: check.checkId });
  receive({ type: 'assessmentResult', requestId: check.requestId, result: { advice: { effort: 'high' } } });
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  receive({ type: 'assessmentResult', requestId: messages.at(-1).requestId, result: {
    advice: { effort: 'high' }, requestedModel: astra, responseModel: astra.id, contextSource: 'chat', contextTurns: 0,
  } });
  await Promise.resolve();
  chip.click();
  assert.match(element('effort-model-used').textContent, /Context from Guide/);
  element('remove-context').click();
  assert.equal(element('effort-details').hidden, true);
  assert.equal(element('attachment').hidden, true);
  element('send').click();
  assert.equal(messages.at(-1).attachmentId, undefined);
  assert.equal(messages.at(-1).draft, 'Implement it');
});

test('Send and Continue wait for a Chat model change and use the new effort', async t => {
  const { messages, receive, element, edit, change, state, mini } = await openSidebar(t, { chat: 'high' });
  const replyModel = element('chat-model');
  const send = element('send');
  const continueReply = element('continue-reply');
  const chip = element('effort-check');
  receive({ type: 'chatState', busy: false, continuationId: 1,
    entries: [{ draft: 'Original', reply: 'Partial', status: 'interrupted', effort: 'high' }] });
  edit('Next question');
  chip.click();
  const check = messages.at(-1);
  change(replyModel, mini.id);
  assert.deepEqual(messages.at(-2), { type: 'assessmentCancel', requestId: check.requestId, checkId: check.checkId });
  assert.deepEqual(messages.at(-1), { type: 'chatModel', id: mini.id });

  const messageCount = messages.length;
  receive({ ...state });
  assert.equal(replyModel.disabled, true);
  assert.equal(send.disabled, true);
  assert.equal(continueReply.disabled, true);
  assert.equal(chip.disabled, true);
  element('composer').dispatchEvent(new window.Event('submit'));
  continueReply.click();
  chip.click();
  assert.equal(messages.length, messageCount);
  edit('Updated next question');
  receive({ ...state, chatModel: mini });
  assert.equal(send.disabled, true);
  receive({ type: 'chatModelSelected' });
  receive({ type: 'assessmentResult', requestId: check.requestId, result: { advice: { effort: 'high' } } });
  await Promise.resolve();
  assert.equal(replyModel.disabled, false);
  assert.equal(continueReply.disabled, false);
  assert.equal(chip.textContent, 'Check draft');
  assert.deepEqual([...element('effort').options].map(option => option.value), ['low']);
  chip.click();
  assert.equal(chip.textContent, 'Checking…');
  send.click();
  assert.deepEqual(messages.at(-1), {
    type: 'chatSend', modelId: mini.id, requestId: messages.at(-1).requestId,
    draft: 'Updated next question', effort: 'low',
  });
  edit('');
});

test('Continue uses the current Chat effort and leaves the next draft and attachment available', async t => {
  const { messages, receive, element, edit, astra } = await openSidebar(t, { chat: 'high' });
  const entries = [{ draft: 'Original', reply: 'Partial', status: 'interrupted', effort: 'low' }];
  const state = { type: 'chatState', entries, busy: false, continuationId: 1 };
  receive(state);
  edit('Next question');
  element('handover').close = () => { element('handover').open = false; };
  receive({ type: 'handoverAttached', mode: 'chat',
    attachment: { id: 'edited', source: 'codex', format: 'brief', text: 'Edited brief' } });
  assert.equal(element('attachment').hidden, false);
  const button = element('continue-reply');
  assert.equal(button.hidden, false);
  button.click();
  assert.deepEqual(messages.at(-1), {
    type: 'chatContinue', continuationId: 1, modelId: astra.id, effort: 'high',
  });
  receive({ type: 'handoverState', chat: null, codex: null, stale: false });
  receive({ ...state, busy: true });
  assert.equal(button.hidden, true);
  assert.equal(element('stop').hidden, false);
  receive({ type: 'handoverState', chat: null, codex: null, stale: false });
  receive({ ...state, continuationId: undefined });
  assert.equal(button.hidden, true);
  assert.equal(element('draft').value, 'Next question');
  element('send').click();
  assert.equal(messages.at(-1).attachmentId, 'edited');
});

test('brief settings stay separate from replies and discard stale generation and discovery results', async t => {
  const { messages, receive, element, change, astra, sol, mini, state } = await openSidebar(t);
  const panel = element('handover');
  panel.showModal = () => { panel.open = true; };
  receive({ type: 'handoverPreview', source: 'chat', dest: 'codex', token: 'preview',
    options: [{ label: 'Here', value: 'current', position: 0 }],
    items: [{ index: 0, text: 'User\nDesign' }] });
  element('handover-options').open = true;
  change(element('context-format'), 'brief');
  const model = element('brief-model');
  const effort = element('brief-effort');
  const provider = element('brief-provider');
  const generate = element('generate-brief');
  const brief = element('brief');
  assert.equal(model.value, astra.id);
  change(model, mini.id);
  assert.deepEqual([...effort.options].map(o => o.value), ['', 'low']);
  change(model, sol.id);
  change(effort, 'high');
  brief.value = 'Keep my edits';
  generate.click();
  const first = messages.at(-1);
  assert.equal(first.provider, 'chatgpt');
  assert.equal(first.modelId, sol.id);
  assert.equal(first.effort, 'high');
  assert.equal(element('chat-model').value, astra.id);
  assert.equal(element('assessment-model').value, astra.id);
  change(effort, 'medium');
  assert.equal(messages.at(-1).action, 'cancelBrief');
  receive({ type: 'handoverBrief', token: first.token, requestId: first.requestId, brief: 'Late' });
  assert.equal(brief.value, 'Keep my edits');
  change(provider, 'ollama');
  const local = messages.at(-1);
  assert.equal(local.action, 'briefModels');
  assert.equal(local.indices, undefined);
  const result = { ...local, type: 'handoverModels', models: [{ id: 'tiny', name: 'Tiny', efforts: [false, true] }] };
  change(provider, 'chatgpt');
  receive(result);
  assert.equal(model.value, sol.id);
  assert.equal(effort.value, 'medium');
  receive({ ...state, modelOptions: [], chatModel: null });
  assert.equal(generate.hidden, true);
  change(provider, 'ollama');
  receive({ ...result, requestId: messages.at(-1).requestId });
  change(effort, 'false');
  generate.click();
  assert.equal(messages.at(-1).provider, 'ollama');
  assert.equal(messages.at(-1).effort, false);
  assert.equal(messages.at(-1).modelId, 'tiny');
  assert.equal(brief.value, 'Keep my edits');
});

test('Chat reviews the Codex effort independently and can run during an on-demand check', async t => {
  const {messages,receive,element,sol,change} = await openSidebar(t, {chat:'high', ['codex.' + 'gpt-6.2-sol']:'low'});
  const panel = element('task');
  panel.showModal = () => {panel.open = true;};
  panel.close = () => {panel.open = false; panel.dispatchEvent(new window.Event('close'));};
  element('handover').close = () => {};
  receive({type:'codexState',model:sol,entries:[],historyRevision:0,busy:false});
  receive({type:'chatState',entries:[{draft:'Fix it',reply:'Add tests',proposal:true,status:'completed'}],
    access:{web:true,files:false},workspaceAvailable:true,historyRevision:1,busy:false});
  /** @type {HTMLButtonElement} */ (document.querySelector('.research-result button')).click();
  assert.equal(messages.at(-1).action,'review');
  receive({type:'taskPreview',id:'task',attachment:{id:'a',text:'Selected'},model:sol,draft:'Add tests',cwd:'/repo',destination:'New'});
  assert.equal(element('task-effort').value,'low');
  element('task-check').click();
  assert.equal(messages.at(-1).mode,'codex');
  assert.equal(messages.at(-1).attachmentId,'a');
  assert.equal(element('task-run').disabled,false);
  element('task-run').click();
  assert.deepEqual(messages.at(-1),{type:'task',action:'run',id:'task',draft:'Add tests',effort:'low'});
  receive({type:'taskAccepted'});
  assert.equal(element('effort').value,'high');
});

test('Appearance restores profile choices and saves changes immediately', async t => {
  const {element, change, messages} = await openSidebar(t, {palette:'ocean', font:'system', fontSize:'16'});
  const root = document.documentElement.dataset;
  for (const [key, initial, value] of /** @type {const} */ ([['spacing','compact','comfortable'], ['palette','ocean','plum'], ['intensity','rich','subtle'], ['font','system','mono'], ['fontSize','16','18']])) {
    assert.equal(root[key], initial);
    assert.equal(element(key).value, initial);
    change(element(key), value);
    assert.equal(root[key], value);
    assert.deepEqual(messages.at(-1), {type:'composerPreference', key, value});
  }
  assert.equal(element('open-settings').getAttribute('aria-label'), 'Settings');
  assert.equal(element('open-settings').textContent.trim(), '⚙︎');
});

test('subtle intensity is restored and retained across palette changes', async t => {
  const {element,change} = await openSidebar(t,{palette:'lagoon',intensity:'subtle'});
  const root = document.documentElement.dataset;
  assert.equal(root.palette,'lagoon');
  for (const palette of ['forest','ocean','plum','lagoon','indigo','rose','ember','amber','slate']) {
    change(element('palette'),palette);
    assert.equal(root.palette,palette);
    assert.equal(root.intensity,'subtle');
  }
  change(element('intensity'),'rich');
  assert.equal(root.palette,'slate');
});

test('Settings open from the header and preserve the draft and effort', async t => {
  const {element, change, messages, edit} = await openSidebar(t, {responseLength:'detailed'});
  const panel = element('settings');
  const open = element('open-settings');
  panel.showModal = () => { panel.open = true; };
  panel.close = () => {
    panel.open = false;
    panel.dispatchEvent(new window.Event('close'));
  };
  const length = element('response-length');
  assert.equal(panel.open, false);
  for (const id of /** @type {const} */ (['access-web', 'access-files', 'chat-model', 'codex-model', 'assessment-source', 'usage'])) {
    assert.ok(panel.contains(element(id)));
  }
  assert.equal(element('reply-settings').hidden, false);
  assert.equal(length.value, 'detailed');
  edit('Explain this');
  const effort = element('effort').value;
  open.click();
  assert.equal(panel.open, true);
  change(length, 'concise');
  assert.deepEqual(messages.at(-1), {type:'composerPreference', key:'responseLength', value:'concise'});
  element('usage').open = true;
  element('close-settings').click();
  assert.equal(panel.open, false);
  assert.equal(element('usage').open, false);
  assert.equal(document.activeElement, open);
  assert.equal(element('effort').value, effort);
  assert.equal(element('draft').value, 'Explain this');
  /** @type {HTMLInputElement} */ (document.querySelector('input[value="codex"]')).click();
  assert.equal(element('reply-settings').hidden, true);
});

test('Guide keeps Chat routing during a check and leaves permissions unchanged',async t => {
  const {messages,receive,element,edit,state} = await openSidebar(t,{localTrigger:'manual'});
  receive({...state,enabled:false});
  receive({type:'chatState',entries:[],busy:false,access:{web:true,files:false},historyRevision:1});
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="chat"]')).click();
  assert.equal(element('route-label').textContent, 'Sends to ChatGPT · Web search · Suggests next steps');
  edit('Rename the Retry button to Try again in the failed-job dialog.');
  element('effort-check').click();
  await new Promise(setImmediate);
  assert.equal(element('route-label').textContent, 'Sends to ChatGPT · Web search · Codex task suggested');
  assert.ok(!messages.some(m => m.type === 'chatAccess' || m.type === 'codexSend'));
  receive({...state,enabled:true});
  element('effort-check').click();
  assert.equal(messages.at(-1).type,'assessmentRequest');
  element('composer').dispatchEvent(new window.Event('submit'));
  assert.equal(messages.at(-1).type,'chatSend');
  assert.equal(messages.at(-1).effort,'medium');
  receive({type:'submission',accepted:true,requestId:messages.at(-1).requestId});
});

test('Codex-only task choice precedes launch and leaves the Chat draft intact',async t => {
  const {messages,receive,element,edit,sol} = await openSidebar(t);
  const panel = element('task');
  panel.showModal = () => {panel.open = true;};
  element('handover').close = () => {};
  edit('Next question');
  receive({type:'taskPreview',id:'t',attachment:{id:'a',text:'Selected'},model:sol,
    draft:'Add tests',cwd:'/repo',destination:'Existing',threadId:'original-thread'});
  assert.match(element('task-target').textContent,/original-thread/);
  assert.equal(element('task-share').checked,true);
  element('task-share').click();
  assert.ok(!messages.some(m => m.action === 'run'));
  element('task-run').click();
  assert.equal(messages.at(-1).share,false);
  assert.equal(element('draft').value,'Next question');
});

test('editing during brief generation discards late content and fidelity leaves the brief intact',async t => {
  const {messages,receive,element,change} = await openSidebar(t);
  element('handover').showModal = () => {};
  receive({type:'handoverPreview',source:'chat',dest:'codex',token:'p',
    options:[{label:'New',value:'new',position:0}],items:[{index:0,text:'User\nDo this'}]});
  change(element('context-format'),'structured');
  change(element('brief-template'),'review');
  element('generate-brief').click();
  const request = messages.at(-1);
  assert.equal(request.template,'review');
  element('brief').value='My edits';
  element('brief').dispatchEvent(new window.Event('input'));
  receive({type:'handoverBrief',token:'p',requestId:request.requestId,brief:'Too late'});
  assert.equal(element('brief').value,'My edits');
  element('check-brief').click();
  const check = messages.at(-1);
  assert.equal(check.check,true);
  receive({type:'handoverBrief',token:'p',requestId:check.requestId,findings:'Check source [1]'});
  assert.equal(element('brief').value,'My edits');
  assert.match(element('fidelity-result').textContent,/Check source/);
});

test('Cona introduces both modes while keeping providers, effort and send destinations explicit', async t => {
  const {element, edit, receive, messages, astra} = await openSidebar(t);
  assert.equal(document.title, 'Conatus');
  assert.equal(element('welcome-title').textContent, 'Ask Cona');
  assert.equal(element('draft').placeholder, 'Ask Cona…');
  assert.equal(element('send').getAttribute('aria-label'), 'Send to ChatGPT');
  edit('Compare two options.');
  const chip = element('effort-check');
  chip.click();
  receive({type:'assessmentResult',requestId:messages.at(-1).requestId,
    result:{advice:{effort:'high'},requestedModel:astra,responseModel:astra.id}});
  await Promise.resolve();
  chip.click();
  assert.equal(element('effort-title').textContent, 'Cona suggests High');
  assert.equal(element('effort').value, 'medium');
  chip.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(element('effort-details').hidden,true);
  assert.equal(document.activeElement,chip);
  const entries = [{draft:'Question',reply:'Reply',status:'completed',effort:'medium'}];
  receive({type:'chatState',entries,busy:false,access:{web:true,files:false}});
  assert.match(document.querySelector('.turn-meta')?.textContent ?? '',/Cona · ChatGPT/);
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  receive({type:'codexState',model:astra,entries,busy:false});
  assert.match(document.querySelector('.turn-meta')?.textContent ?? '',/Cona · Codex/);
  assert.equal(element('draft').placeholder,'Give Cona a workspace task…');
  assert.equal(element('send').getAttribute('aria-label'),'Send to Codex');
});

test('Chat offers a folder choice independently of web search', async t => {
  const {messages, receive, element} = await openSidebar(t);
  receive({type:'chatState', entries:[], access:{web:true,files:false}, root:'/repo',
    workspaceAvailable:true, askFiles:true, busy:false});
  assert.equal(element('file-choice').hidden,false);
  element('deny-files').click();
  assert.deepEqual(messages.at(-1),{type:'chatAccess',root:'/repo',files:false,web:true});
  element('allow-files').click();
  assert.deepEqual(messages.at(-1),{type:'chatAccess',root:'/repo',files:true,web:true});
  element('access-web').click();
  assert.deepEqual(messages.at(-1),{type:'chatAccess',web:false});
});

test('Ollama routing keeps the draft and hides cloud-only controls', async t => {
  const {element, receive, messages, edit} = await openSidebar(t);
  receive({type:'codexState',model:null,entries:[],loading:false,busy:false});
  edit('Read the project notes');
  element('local-provider').click();
  assert.deepEqual(messages.at(-1), {type:'chooseProvider',ollama:true});
  const ollama = 'example:local';
  receive({type:'assessmentState', ollama, enabled:false, modelOptions:[],
    chatModel:{id:'ollama/'+ollama,name:ollama,efforts:['low'],defaultEffort:'low'}});
  receive({type:'chatState',ollama,access:{web:false,files:true},entries:[],workspaceAvailable:true});
  assert.match(element('route-label').textContent,/Ollama · example:local/);
  assert.equal(element('send').getAttribute('aria-label'),'Send to Ollama');
  assert.equal(element('draft').value,'Read the project notes');
  assert.ok(element('access-web').disabled);
  assert.ok(element('chat-model-field').hidden);
  assert.ok(element('assessment-toggle').hidden);
  assert.equal(element('brief-provider').value,'ollama');
  edit('');
  element('default-provider').click();
  assert.deepEqual(messages.at(-1),{type:'chooseProvider',ollama:false});
});

test('Codex offers a reviewed return to Guide with follow-ups, draft and Chat effort intact', async t => {
  const {messages, receive, edit, astra} = await openSidebar(t, {chat:'high', selection:'manual'}, {mode:'codex'});
  const entry = {draft:'Implement',reply:'Done',status:'completed'};
  const task = {id:'task',index:0,state:'completed',summary:'2 files',canShare:true};
  receive({type:'chatState',entries:[entry],tasks:[task],busy:false});
  const codex = {type:'codexState',model:astra,entries:[{...entry,taskId:'task'},{...entry,draft:'Verify'}]};
  receive({...codex,busy:true});
  const finish = element('finish-guided');
  assert.ok(finish.hidden);
  receive({...codex,busy:false});
  assert.equal(finish.hidden,false);
  edit('What should we do next?');
  finish.click();
  assert.deepEqual(messages.at(-1),{type:'task',action:'finish',id:'task'});
  receive({type:'handoverPreview',guided:true,source:'codex',dest:'chat',token:'review',taskIndex:0,
    options:[{value:'current',label:'Current conversation',position:0}],
    items:[{index:0,text:'User\nImplement'},{index:1,text:'User\nVerify'}]});
  assert.equal(element('handover-title').textContent,'Return to Guide');
  assert.equal(element('exchanges').querySelectorAll('input:checked').length,2);
  element('attach-context').click();
  assert.deepEqual(messages.at(-1).indices,[0,1]);
  receive({type:'handoverAttached',guided:true,mode:'chat',
    attachment:{id:'approved',source:'codex',format:'original',indices:[0,1],text:'Results'}});
  assert.ok(document.querySelector('input[value="chat"][name="mode"]:checked'));
  assert.equal(document.activeElement,element('draft'));
  assert.equal(element('draft').value,'What should we do next?');
  assert.equal(element('effort').value,'high');
  assert.ok(finish.hidden);
  assert.ok(!messages.some(m => ['chatSend','codexSend'].includes(m.type)));
  element('send').click();
  assert.equal(messages.at(-1).type,'chatSend');
  assert.equal(messages.at(-1).attachmentId,'approved');
});

for (const [savedMode, expected] of [['auto','chat'],['chat','chat'],['codex','codex']]) {
  test('restores saved mode ' + savedMode + ' without rewriting history',async t => {
    const {element,messages} = await openSidebar(t,{}, {mode:savedMode,draft:'Keep this'});
    assert.ok(document.querySelector('[name=mode][value='+expected+']:checked'));
    assert.equal(element('draft').value,'Keep this');
    assert.ok(!messages.some(m => m.action === 'attach' || m.type.endsWith('Send')));
  });
}

test('a conversational follow-up offers one review dialog with independent automation consent', async t => {
  const {receive,messages,element,change,sol,astra,edit} = await openSidebar(t, {chat:'high'});
  edit('My unsent question');
  receive({type:'codexState',model:sol,entries:[],busy:false});
  receive({type:'chatState',entries:[{draft:"okay what's next?",reply:'Extract history',proposal:true,status:'completed'}],
    busy:false,access:{web:true,files:true}});
  receive({type:'workflowState',version:4,env:{model:astra.id,checker:'rules',web:true,files:true}});
  const review = /** @type {HTMLButtonElement} */ (document.querySelector('.research-result .review-task'));
  assert.equal(review.closest('details'),null);
  review.click();
  assert.equal(messages.at(-1).action,'review');
  receive({type:'handoverPreview',token:'sel',inline:true,index:0,instructions:'Extract history',
    source:'chat',dest:'codex',items:[{index:0,text:"User\nokay what's next?"}],
    options:[{label:'Linked',value:'linked',position:0},{label:'New',value:'new',position:0}]});
  assert.equal(element('handover').open,false);
  assert.ok(element('task').open);
  assert.equal(element('task-draft').value,'Extract history');
  assert.equal(messages.at(-1).action,'prepare');
  const preview = {type:'taskPreview',token:'sel',selectionId:messages.at(-1).selectionId,id:'first',
    draft:'Extract history',attachment:{id:'a',text:"User\nokay what's next?"},model:sol,cwd:'/repo',destination:'Linked'};
  receive(preview);
  change(element('task-effort'),'low');
  element('task-draft').value='Extract and test history';
  element('task-draft').dispatchEvent(new window.Event('input'));
  change(element('destination'),'new');
  const selectionId = messages.at(-1).selectionId;
  receive(preview);
  assert.equal(element('task-run').disabled,true);
  receive({...preview,selectionId,id:'current',destination:'New'});
  assert.equal(element('task-effort').value,'low');
  assert.equal(element('task-draft').value,'Extract and test history');
  assert.equal(element('automate').checked,false);
  element('automate').click();
  assert.equal(element('flow-goal').value,'');
  assert.equal(element('task-run').disabled,true);
  assert.equal(element('flow-adaptive').checked,false);
  element('flow-goal').value='Improve maintainability';
  element('flow-goal').dispatchEvent(new window.Event('input'));
  element('task-share').click();
  assert.equal(element('automate').disabled,true);
  assert.equal(element('automate').checked,false);
  element('task-share').click();
  element('automate').click();
  element('flow-adaptive').click();
  assert.equal(element('flow-effort').value,'high');
  assert.equal(element('draft').value,'My unsent question');
  assert.ok(!messages.some(m => m.action === 'run'));
  element('task-run').click();
  assert.deepEqual(messages.at(-1),{type:'task',action:'run',id:'current',draft:'Extract and test history',effort:'low',
    automation:{version:4,goal:'Improve maintainability',adaptive:true,effort:'high'}});
});

test('a pending attachment is visible only in its destination across instant switches',async t => {
  const {receive,element,sol} = await openSidebar(t);
  receive({type:'codexState',model:sol,entries:[],busy:false});
  receive({type:'handoverAttached',mode:'codex',attachment:{source:'chat',text:'context',id:'a'}});
  const modes = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[name=mode]'));
  modes[0].click();
  assert.equal(element('attachment').hidden,true);
  modes[1].click();
  assert.equal(element('attachment').hidden,false);
});

test('live usage is optional, follows concurrent streams and stops with the last reply',async t => {
  const {element,receive,messages,change,sol} = await openSidebar(t);
  const select = element('liveUsage');
  const panel = element('live-rates');
  const stream = (type,reply,busy=true) => receive({type,model:sol,busy,
    entries:[{id:type,draft:'test',status:busy ? 'inProgress' : 'completed',reply}]});
  stream('chatState','Existing response');
  assert.equal(select.value,'off');
  assert.ok(panel.hidden);
  change(select,'text');
  assert.deepEqual(messages.at(-1),{type:'composerPreference',key:'liveUsage',value:'text'});
  assert.ok(!panel.hidden);
  assert.match(panel.textContent,/Guide≈0.0 tok\/s10s avg 0.0/);
  assert.equal(panel.querySelector('svg')?.getAttribute('display'),'none');
  stream('codexState','');
  stream('codexState','Generated code');
  assert.equal(panel.childElementCount,2);
  change(select,'graph');
  assert.equal(panel.querySelectorAll('svg[display="block"]').length,2);
  assert.equal(panel.querySelectorAll('polyline').length,4);
  assert.match(panel.textContent,/Work≈[1-9]/);
  assert.match(panel.textContent,/≈4 reply tokens/);
  stream('chatState','Finished',false);
  assert.equal(panel.childElementCount,1);
  assert.doesNotMatch(panel.textContent,/Guide/);
  stream('codexState','Stopped',false);
  assert.ok(panel.hidden);
  assert.equal(panel.childElementCount,0);
  stream('chatState','New');
  change(select,'off');
  assert.ok(panel.hidden);
  assert.ok(!messages.some(m => m.type === 'usage' && m.action === 'retain'));
});

test('graph preference restores without enabling usage retention',async t => {
  const {element,receive} = await openSidebar(t,{liveUsage:'graph'});
  assert.equal(element('liveUsage').value,'graph');
  assert.equal(element('retain').checked,false);
  receive({type:'chatState',busy:true,entries:[{id:'live',draft:'Hello',reply:'',status:'inProgress'}]});
  assert.ok(element('live-rates').querySelector('svg[display="block"]'));
});

test('Usage leaves Guide, its pending check, scroll and effort intact until a real route change', async t => {
  const {element, messages, edit, receive, astra} = await openSidebar(t,{chat:'low'});
  const usage = element('show-usage');
  const conversation = element('conversation');
  Object.defineProperties(conversation,{scrollHeight:{value:900},clientHeight:{value:300}});
  conversation.scrollTop = 130;
  edit('Compare these designs.');
  element('effort-check').click();
  const check = messages.at(-1);
  assert.equal(check.type,'assessmentRequest');
  const before = messages.length;
  usage.click();
  assert.equal(usage.getAttribute('aria-pressed'),'true');
  assert.equal(element('workspace').hidden,true);
  assert.equal(element('dashboard').hidden,false);
  element('composer').dispatchEvent(new window.Event('submit'));
  conversation.scrollTop = 0;
  receive({type:'assessmentResult',requestId:check.requestId,
    result:{advice:{effort:'high'},requestedModel:astra,responseModel:astra.id}});
  await Promise.resolve();
  /** @type {HTMLInputElement} */ (document.querySelector('[name="mode"][value="chat"]')).click();
  assert.equal(element('workspace').hidden,false);
  assert.equal(conversation.scrollTop,130);
  assert.equal(element('dashboard').hidden,true);
  assert.equal(element('draft').value,'Compare these designs.');
  assert.equal(element('effort').value,'low');
  assert.equal(element('effort-check').textContent,'Suggest High');
  assert.deepEqual(messages.slice(before),[{type:'usage',action:'sync'},{type:'usage',action:'close'}]);
  usage.click();
  /** @type {HTMLInputElement} */ (document.querySelector('[name="mode"][value="codex"]')).click();
  assert.equal(element('dashboard').hidden,true);
  assert.equal(messages.at(-1).type,'codexConnect');
  assert.equal(element('draft').value,'Compare these designs.');
  assert.notEqual(element('effort-check').textContent,'Suggest High');
});

test('Usage follows background streams and Escape returns to Work without reconnecting',async t => {
  const {element,receive,sol,messages} = await openSidebar(t,{liveUsage:'text'},{mode:'codex'});
  const work = reply => receive({type:'codexState',busy:true,model:sol,historyRevision:0,
    entries:[{id:'live',draft:'Update',status:'inProgress',reply}]});
  let sample = () => {};
  t.mock.method(window,'setInterval',callback => { sample = callback; return 1; });
  work('First');
  const before = messages.length;
  element('show-usage').click();
  work('First and second');
  sample();
  assert.match(element('running').textContent,/Work running/);
  assert.ok(element('dashboard').contains(element('live-rates')));
  assert.match(element('live-rates').textContent,/Work≈[1-9]/);
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));
  assert.equal(document.activeElement,element('show-usage'));
  assert.ok(element('workspace').contains(element('live-rates')));
  assert.equal(element('stop').hidden,false);
  assert.match(element('turns').textContent,/First and second/);
  assert.deepEqual(messages.slice(before).map(m=>m.type),['usage','usage']);
});

test('Usage reports provider totals once, preserves ratings and shares its subscription with Settings',async t => {
  const {element,receive,change,messages} = await openSidebar(t);
  const base = {start:Date.now()-500,end:Date.now(),session:'s',workflow:'w',status:'completed'};
  const state = {type:'usageState',session:'s',persist:true,rows:[
    {...base,id:'task',kind:'codex',total:100,input:90,cached:20,output:10,reasoning:3,effort:'high'},
    {...base,id:'check',kind:'check',provider:'rules',recommendation:'medium'},
    {...base,id:'review',kind:'chat',automatic:true,fallback:true,total:200,effort:'medium'},
    {...base,id:'other',kind:'brief',total:900,session:'earlier'},
  ]};
  const report = element('report'), content = element('measurements');
  element('show-usage').click();
  receive(state);
  assert.equal(content.querySelector('.token-total')?.textContent,'300');
  assert.equal(element('overall-tokens').textContent,'Overall tokens · 1,200 (partial) · All retained records');
  assert.match(content.textContent,/2 of 3 records/);
  assert.match(content.textContent,/Effort Check · 1Unavailable/);
  assert.match(content.textContent,/Guide · Medium × 1/);
  assert.match(content.textContent,/Work · High × 1/);
  assert.match(content.querySelector('svg')?.getAttribute('aria-label') ?? '',/300/);
  change(element('period'),'7');
  assert.equal(content.querySelector('.token-total')?.textContent,'1,200');
  change(report,'workflows');
  assert.match(element('overall-tokens').textContent,/1,200/);
  assert.match(content.textContent,/1 automatic reviews · 1 fallbacks · 1 checks/);
  assert.match(content.textContent,/Reported tokens 300 \(partial coverage\)/);
  change(report,'tasks');
  const task = content.querySelector('details');
  assert.ok(task);
  task.open = true;
  change(content.querySelector('select'),'met');
  assert.deepEqual(messages.at(-1),{type:'usage',action:'rate',id:'task',rating:'met'});
  receive({...state, rows:[{...state.rows[0],rating:'met'}]});
  assert.ok(content.querySelector('details')?.open);
  assert.equal(content.querySelector('select')?.value,'met');
  element('usage-settings').click();
  assert.ok(element('usage').open);
  assert.ok(element('retain').checked);
  element('clear-usage').click();
  assert.equal(messages.at(-1).action,'clear');
  element('close-settings').click();
  element('settings').dispatchEvent(new window.Event('close'));
  element('usage').dispatchEvent(new window.Event('toggle'));
  assert.equal(messages.at(-1).action,'clear');
  receive({...state,rows:[]});
  assert.match(content.textContent,/No activity/);
  element('show-usage').click();
  assert.equal(messages.at(-1).action,'close');
  assert.equal(messages.some(m=>m.action === 'retain'),false);
});

test('Usage pages large histories and keeps missing counts distinct from zero',async t => {
  const {element,receive,change} = await openSidebar(t);
  const content = element('measurements');
  const now = Date.now();
  const rows = Array.from({length:2000},(_,i)=>({
    id:String(i),kind:'chat',session:'s',start:now,end:now,status:'completed',
  }));
  const data = {type:'usageState',session:'s',persist:false,rows};
  element('show-usage').click();
  receive(data);
  assert.equal(content.querySelector('.token-total')?.textContent,'Unavailable');
  assert.equal(content.querySelector('svg'),null);
  change(element('report'),'requests');
  assert.equal(content.querySelectorAll('details').length,50);
  assert.equal(content.querySelector('details')?.id,'request-1999');
  content.querySelector('button')?.click();
  assert.equal(content.querySelectorAll('details').length,100);
  assert.equal(document.activeElement?.parentElement?.id,'request-1949');
  change(element('report'),'overview');
  receive({...data,rows:[{...rows[0],total:0}]});
  assert.equal(content.querySelector('.token-total')?.textContent,'0');
});

test('Guide offers a reviewed checklist and per-run guidance approval without replacing the composer', async t => {
  const {receive,messages,element,sol,astra,edit} = await openSidebar(t);
  edit('Keep this');
  receive({type:'codexState',model:sol,entries:[],busy:false});
  receive({type:'chatState',entries:[],busy:false,root:'/repo',workspaceAvailable:true,access:{web:true,files:true}});
  element('access-skills').click();
  assert.deepEqual(messages.at(-1),{type:'chatAccess',web:true,root:'/repo',skills:true});
  receive({type:'workflowState',version:2,env:{model:astra.id,checker:'apple',checkModel:'Apple',files:true,skills:true}});
  const steps = '- [ ] Extract selection and run tests\n- [ ] Check README';
  const instructions = 'Plan title: Selection refactoring\nGoal: Isolate selection logic.\n\n' + steps;
  receive({type:'handoverPreview',token:'p',inline:true,index:0,instructions,
    source:'chat',dest:'codex',items:[{index:0,text:'User\nExtract selection logic'}],
    options:[{label:'New',value:'new',position:0}]});
  receive({type:'taskPreview',token:'p',selectionId:messages.at(-1).selectionId,id:'p',draft:instructions,
    attachment:{id:'a',text:'User\nExtract selection logic'},model:sol,cwd:'/repo',destination:'New'});
  element('automate').click();
  assert.equal(element('plan-editor').open,true);
  assert.equal(element('plan-pending').value,steps);
  assert.equal(element('flow-local-field').hidden,false);
  assert.equal(element('flow-local').checked,false);
  assert.equal(element('flow-verifier').textContent,'Apple');
  element('flow-local').click();
  assert.equal(element('plan-title').value,'Selection refactoring');
  assert.equal(element('flow-goal').value,'Isolate selection logic.');
  element('flow-goal').value='Isolate and test selection logic.';
  element('plan-title').value='Selection cleanup';
  assert.equal(element('flow-commit-field').hidden,false);
  assert.equal(element('flow-commit').checked,false);
  const policy = element('flow-policy');
  const commit = element('flow-commit');
  assert.equal(policy.value,'review');
  policy.value='complete';
  policy.dispatchEvent(new window.Event('change'));
  assert.equal(commit.checked,true);
  policy.value='review';
  policy.dispatchEvent(new window.Event('change'));
  assert.equal(commit.checked,false);
  policy.value='complete';
  policy.dispatchEvent(new window.Event('change'));
  commit.click();
  element('plan-notes').dispatchEvent(new window.Event('input'));
  assert.equal(commit.checked,false);
  commit.click();
  assert.match(element('flow-policy-info').textContent,/same model and effort/);
  assert.equal(element('flow-work-adaptive').checked,false);
  element('flow-work-adaptive').click();
  assert.match(element('flow-policy-info').textContent,/Local rules/);
  assert.equal(element('task-guidance').checked,false);
  element('task-guidance').click();
  element('task-draft').value='Extract selection and run tests';
  element('task-draft').dispatchEvent(new window.Event('input'));
  assert.equal(element('task-guidance').checked,false);
  element('plan-pending').value='x'.repeat(301);
  element('plan-pending').dispatchEvent(new window.Event('input'));
  assert.ok(element('task-run').disabled);
  element('plan-pending').value=steps;
  element('plan-pending').dispatchEvent(new window.Event('input'));
  assert.equal(element('flow-local').checked,false);
  element('flow-local').click();
  assert.ok(!element('task-run').disabled);
  element('task-run').click();
  assert.equal(messages.at(-1).automation.runUntilComplete,true);
  assert.equal(messages.at(-1).automation.adaptiveWork,true);
  assert.equal(messages.at(-1).automation.localReview,true);
  assert.equal(messages.at(-1).automation.commitMilestones,true);
  assert.equal(messages.at(-1).automation.goal,'Isolate and test selection logic.');
  assert.equal(messages.at(-1).automation.planTitle,'Selection cleanup');
  assert.deepEqual(messages.at(-1).automation.plan,{pending:['Extract selection and run tests','Check README'],notes:''});
  assert.ok(!messages.at(-1).guidance);
  assert.equal(element('draft').value,'Keep this');
});

test('attached context overrides the milestone for display, pending checks and Send', async t => {
  const { receive, messages, element, astra, edit } = await openSidebar(t, { chat: 'low' });
  const plan = title => receive({ type: 'workflowState', version: 2, active: true, env: { model: astra.id },
    workflow: { id: 'one', stage: 'approval', goal: 'Clean up', plan: { completed: [], pending: [title] } } });
  plan('Check retries');
  const phrase = 'Next step';
  edit(phrase);
  assert.match(element('plan-context').textContent, /Check retries/);
  const attachment = { id: 'approved', source: 'codex', text: 'Review the changes', format: 'brief' };
  receive({ type: 'handoverAttached', mode: 'chat', attachment });
  assert.equal(element('plan-context').hidden, true);
  element('effort-check').click();
  const check = messages.at(-1);
  assert.equal(check.type, 'assessmentRequest');
  assert.equal(check.draft, phrase);
  assert.equal(check.attachmentId, attachment.id);
  plan('Update docs');
  assert.equal(messages.at(-1), check);
  assert.equal(element('plan-context').hidden, true);
  element('send').click();
  const sent = messages.at(-1);
  assert.equal(sent.type, 'chatSend');
  assert.equal(sent.draft, phrase);
  assert.equal(sent.attachmentId, attachment.id);
  assert.equal(sent.effort, 'low');
  receive({ type: 'submission', requestId: sent.requestId, accepted: false });
  element('remove-context').click();
  assert.equal(messages.some(m => m.type === 'assessmentCancel' && m.requestId === check.requestId), true);
  assert.match(element('plan-context').textContent, /Update docs/);
});

test('plan progress, export and next-step checks follow the active pair without stale advice or automatic sends',async t => {
  const {receive,messages,element,astra,edit} = await openSidebar(t,{chat:'low'});
  const workflow = {id:'one',task:'t',stage:'approval',count:3,goal:'Clean up',effort:'low',plan:{
    completed:[{title:'Isolate logic',evidence:'Unit tests passed',documentation:'README current'}],
    pending:['Check retry handling'],notes:'Preserve behaviour'}};
  const state = {type:'workflowState',version:2,env:{model:astra.id,checker:'rules'},active:true,workflow};
  receive(state);
  assert.match(element('plan-summary').textContent,/1\/2 milestones met/);
  assert.match(element('plan-items').textContent,/Unit tests passed/);
  assert.equal(element('plan-progress').value,1);
  element('plan-export').click();
  assert.equal(messages.at(-1).action,'export');
  element('plan-draft').click();
  assert.equal(element('draft').value,'Check retry handling');
  edit('Continue with the next step');
  element('plan-draft').click();
  assert.equal(element('draft').value,'Continue with the next step');
  assert.equal(element('plan-context').hidden,false);
  element('effort-check').click();
  const pending = messages.at(-1);
  assert.equal(pending.draft,'Check retry handling');
  receive({...state,workflow:{...workflow,plan:{...workflow.plan,pending:['Update docs']}}});
  assert.equal(messages.at(-1).type,'assessmentCancel');
  receive({type:'assessmentResult',requestId:pending.requestId,result:{advice:{effort:'high'}}});
  await Promise.resolve();
  assert.equal(element('effort-check').textContent,'Check draft');
  assert.equal(messages.some(m => m.type === 'chatSend' || m.type === 'codexSend'),false);
  element('send').click();
  assert.match(messages.at(-1).draft,/Current milestone · Update docs/);
  assert.equal(messages.at(-1).effort,'low');
  receive({...state,active:false,workflow:undefined});
  assert.ok(element('workflow').hidden);
  assert.ok(element('plan-context').hidden);
});

test('returning to Guide shows the latest automated outcome and correction without sending', async t => {
  const {receive, edit, messages, astra} = await openSidebar(t);
  const modes = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[name=mode]'));
  edit('Keep my notes');
  modes[1].click();
  const workflow = {id:'flow', goal:'Save items', task:'new', stage:'approval', count:2};
  const state = {type:'workflowState', active:true, env:{model:astra.id}, workflow};
  receive(state);
  const task = {id:'new', index:0, share:true, state:'completed', summary:'Recorded changes · 1 file\nUpdated store.js'};
  const review = {draft:'Review', status:'completed', reviewTask:'new', decision:'correct',
    reply:'Review findings', milestone:{evidence:'Saving works but duplicates remain.'}, instructions:'Reject duplicate IDs.'};
  const chat = {type:'chatState', tasks:[task], entries:[{...review,reviewTask:'old',reply:'Previous'},review]};
  receive(chat);
  assert.equal(element('flow-result').hidden,true);
  modes[0].click();
  assert.equal(element('flow-result').hidden,false);
  assert.equal(element('flow-outcome').textContent,review.milestone.evidence);
  assert.equal(element('flow-summary').textContent,task.summary);
  assert.match(element('flow-next').textContent,/Review the correction · Reject duplicate IDs/);
  assert.equal(element('draft').value,'Keep my notes');
  assert.ok(!messages.some(m => ['chatSend','codexSend','workflow','task'].includes(m.type)));
  element('flow-details').open = true;
  receive({...state,workflow:{...workflow,task:'another',stage:'working'}});
  assert.equal(element('flow-result').hidden,true);
  assert.equal(element('flow-details').open,false);
});

test('Guide distinguishes pending, blocked, complete and failed automation results', async t => {
  const {receive} = await openSidebar(t);
  const task = {id:'one', index:0, share:true, state:'completed', summary:'No completed file changes recorded.'};
  const stage = value => receive({type:'workflowState',active:true,workflow:{id:'w',task:'one',count:1,stage:value}});
  const entry = {draft:'Review', status:'completed',reviewTask:'one'};
  receive({type:'chatState',tasks:[task],entries:[{...entry,reply:'Invalid JSON'}]});
  stage('reviewing');
  assert.equal(element('flow-outcome').textContent,'completed');
  assert.match(element('flow-next').textContent,/Wait for Guide/);
  receive({type:'chatState',tasks:[task],entries:[{...entry,decision:'blocked',reply:'Which folder?'}]});
  stage('paused');
  assert.equal(element('flow-outcome').textContent,'Which folder?');
  assert.match(element('flow-next').textContent,/Answer the question/);
  receive({type:'chatState',tasks:[task],entries:[{...entry,decision:'complete',reply:'All checks passed.'}]});
  stage('complete');
  assert.match(element('flow-next').textContent,/final report/);
  stage('paused');
  receive({type:'chatState',tasks:[{...task,state:'failed'}],entries:[]});
  assert.equal(element('flow-outcome').textContent,'failed');
  assert.match(element('flow-next').textContent,/Open Work/);
  receive({type:'chatState',tasks:[{...task,share:false}],entries:[]});
  assert.equal(element('flow-result').hidden,true);
});

test('each mode can pause and resume following independently across pane switches', async t => {
  const {receive, astra} = await openSidebar(t);
  const active = element('conversation'), other = element('other-conversation');
  let height = 800;
  for (const pane of [active, other]) {
    Object.defineProperties(pane,{scrollHeight:{get:()=>height},clientHeight:{value:300}});
  }
  const guide = () => receive({type:'chatState',busy:true,entries:[{draft:'Read',status:'inProgress',reply:'Guide'}]});
  guide();
  receive({type:'codexState',model:astra,busy:true,entries:[{draft:'Run',status:'inProgress',reply:'Work'}]});
  element('split').click();
  assert.equal(active.scrollTop,height);
  active.scrollTop = 110;
  active.dispatchEvent(new window.Event('scroll'));
  assert.equal(element('follow-active').hidden,false);
  height += 100;
  guide();
  assert.equal(active.scrollTop,110);
  assert.equal(other.scrollTop,height);
  element('switch-pane').click();
  assert.equal(other.scrollTop,110);
  assert.equal(element('follow-active').hidden,true);
  assert.equal(element('follow-other').hidden,false);
  element('split').click();
  other.scrollTop = 0;
  element('split').click();
  assert.equal(other.scrollTop,110);
  element('follow-other').click();
  assert.equal(other.scrollTop,height);
  assert.equal(element('follow-other').hidden,true);
  height += 100;
  guide();
  assert.equal(other.scrollTop,height);
  other.scrollTop = 150;
  other.dispatchEvent(new window.Event('scroll'));
  other.scrollTop = height - 300;
  other.dispatchEvent(new window.Event('scroll'));
  assert.equal(element('follow-other').hidden,true);
});

test('progress renders inline milestone formatting without active content', async t => {
  const {receive} = await openSidebar(t);
  const plan = {completed:[],pending:['**M3 — Restrict scope.** Check `git` <img src=x> [link](https://example.org)']};
  receive({type:'workflowState',active:true,workflow:{id:'w',stage:'working',count:2,plan}});
  const summary = element('plan-summary');
  assert.equal(summary.querySelector('strong')?.textContent,'M3 — Restrict scope.');
  assert.equal(summary.querySelector('code')?.textContent,'git');
  assert.equal(summary.querySelector('img,a'),null);
  assert.equal(element('plan-items').querySelector('strong')?.textContent,'M3 — Restrict scope.');
});

test('split view follows both live sessions while one composer targets the selected mode', async t => {
  const {receive, edit, astra, messages} = await openSidebar(t);
  const guide = reply => receive({type:'chatState',busy:true,entries:[{draft:'Research',status:'inProgress',reply}]});
  const work = reply => receive({type:'codexState',model:astra,busy:true,entries:[{draft:'Implement',status:'inProgress',reply}]});
  guide('Checking docs');
  work('Running tests');
  assert.ok(!element('guide-live').hidden && !element('work-live').hidden);
  assert.ok(element('other-pane').hidden);
  edit('Keep this draft');
  element('split').click();
  assert.equal(element('split').getAttribute('aria-pressed'),'true');
  assert.equal(element('send-target').textContent,'Send to Guide');
  assert.match(element('turns').textContent,/Checking docs/);
  work('Tests passed');
  assert.match(element('other-turns').textContent,/Tests passed/);
  element('switch-pane').click();
  guide('Found docs');
  assert.equal(element('send-target').textContent,'Send to Work');
  assert.match(element('other-turns').textContent,/Found docs/);
  assert.match(element('turns').textContent,/Tests passed/);
  assert.equal(element('draft').value,'Keep this draft');
  receive({type:'chatState',busy:false,entries:[]});
  assert.ok(element('guide-live').hidden && !element('work-live').hidden);
  assert.equal(element('other-turns').children.length,0);
  element('split').click();
  assert.ok(element('other-pane').hidden && element('send-target').hidden);
  assert.ok(!messages.some(m => ['chatSend','codexSend'].includes(m.type)));
});

test('automation names the active reviewer in both modes and warns only for interrupting Work drafts', async t => {
  const {receive, edit, astra} = await openSidebar(t);
  const plan = {completed:[{title:'First'}],pending:['Second','Third']};
  const stage = value => receive({type:'workflowState',active:true,workflow:{id:'w',stage:value,count:2,plan}});
  receive({type:'codexState',model:astra,busy:false,entries:[]});
  stage('working');
  assert.match(element('flow-stage').textContent,/Work is implementing milestone 2 of 3/);
  stage('reviewing');
  edit('proceed');
  assert.ok(element('review-warning').hidden);
  element('split').click();
  element('switch-pane').click();
  assert.match(element('flow-stage').textContent,/Guide is reviewing milestone 2 of 3/);
  assert.equal(element('review-warning').hidden,false);
  edit(' ');
  assert.ok(element('review-warning').hidden);
  edit('proceed');
  assert.equal(element('review-warning').hidden,false);
  stage('approval');
  assert.ok(element('review-warning').hidden);
  assert.match(element('flow-stage').textContent,/approval.*Guide/);
  receive({type:'workflowState',active:true,workflow:{id:'w',stage:'approval',count:2,
    plan:{...plan,last:{met:false,evidence:'Missing coverage'}}}});
  assert.match(element('flow-stage').textContent,/Milestone unverified/);
  stage('checking');
  assert.equal(element('review-warning').hidden,false);
  receive({type:'workflowState',active:false});
  assert.ok(element('review-warning').hidden && element('workflow').hidden);
  assert.equal(element('draft').value,'proceed');
});

test('Resume previews optional direct Work summaries and resets consent on reopening', async t => {
  const {receive,messages,element,astra} = await openSidebar(t,{chat:'low'});
  const workflow = {id:'one',task:'t',stage:'paused',count:1,goal:'Clean up',effort:'low',
    plan:{completed:[],pending:['Check retry handling'],notes:''}};
  const followUps = ['Changed list.js'];
  receive({type:'workflowState',version:2,env:{model:astra.id,checker:'rules'},active:true,workflow,followUps});
  element('flow-pause').click();
  assert.equal(element('flow-summaries').textContent,followUps[0]);
  assert.equal(element('flow-share-later').checked,false);
  element('flow-share-later').click();
  element('flow-resume').click();
  assert.equal(messages.at(-1).action,'resume');
  assert.deepEqual(messages.at(-1).config.followUps,followUps);
  element('flow-pause').click();
  element('flow-resume').click();
  assert.equal(messages.at(-1).config.followUps,undefined);
});

test('keeping a saved plan in a new thread requires link approval and result sharing', async t => {
  const {receive,messages,element,sol,astra} = await openSidebar(t);
  receive({type:'codexState',model:sol,entries:[],busy:false});
  receive({type:'chatState',entries:[],busy:false,access:{web:false,files:false}});
  receive({type:'workflowState',version:1,active:true,env:{model:astra.id},
    workflow:{id:'w',task:'t',stage:'paused',count:1,goal:'Improve storage',project:{name:'storage.md'},
      plan:{completed:[{title:'Save'}],pending:['Restore','Export'],notes:'Keep SQLite'}}});
  receive({type:'handoverPreview',token:'p',inline:true,index:0,instructions:'Restore',
    source:'chat',dest:'codex',items:[{index:0,text:'User\nContinue plan'}],options:[
      {label:'Current',value:'current',position:0},{label:'Keep plan',value:'checkpoint',position:0,replace:true}]});
  assert.equal(element('automate').checked,false);
  element('destination').value = 'checkpoint';
  element('destination').dispatchEvent(new window.Event('change'));
  assert.equal(element('task-run').disabled,true);
  const replace = element('replace-link').querySelector('input');
  assert.ok(replace);
  replace.click();
  assert.equal(messages.at(-1).destination,'checkpoint');
  receive({type:'taskPreview',token:'p',selectionId:messages.at(-1).selectionId,id:'p',draft:'Restore',
    attachment:{id:'a',text:'Saved plan background'},model:sol,cwd:'/repo',destination:'Keep plan'});
  assert.match(element('project-step').textContent,/storage.md · Restore/);
  assert.equal(element('flow-policy').value,'review');
  assert.equal(element('automate').checked,true);
  assert.equal(element('automate').disabled,true);
  element('task-share').click();
  assert.equal(element('task-run').disabled,true);
  element('task-share').click();
  element('task-run').click();
  assert.equal(messages.at(-1).automation.planTask,'t');
  assert.equal(messages.at(-1).automation.runUntilComplete,undefined);
});

test('project plans keep the checklist in Markdown and confirm only the next task', async t => {
  const {receive,messages,element,sol,astra,edit} = await openSidebar(t);
  edit('Keep this draft');
  receive({type:'codexState',model:sol,entries:[],busy:false});
  receive({type:'chatState',entries:[],busy:false,access:{web:false,files:false}});
  receive({type:'workflowState',version:1,env:{model:astra.id}});
  element('project-plans').click();
  assert.equal(messages.at(-1).action,'plans');
  const project = {goal:'Improve storage',project:{name:'storage.md'},plan:{
    completed:[{title:'Save'}],pending:['2. Restore','Export'],notes:'Keep SQLite'}};
  receive({type:'handoverPreview',project,token:'p',inline:true,index:0,instructions:'2. Restore',
    source:'chat',dest:'codex',items:[{index:0,text:'User\nContinue plan'}],
    options:[{label:'New',value:'new',position:0}]});
  receive({type:'taskPreview',token:'p',selectionId:messages.at(-1).selectionId,id:'p',draft:'2. Restore',
    attachment:{id:'a',text:'User\nContinue plan'},model:sol,cwd:'/repo',destination:'New'});
  assert.equal(element('plan-editor').hidden,true);
  assert.equal(element('goal-field').hidden,true);
  assert.match(element('project-step').textContent,/storage.md · 2. Restore/);
  assert.equal(element('flow-policy-field').hidden,false);
  element('flow-policy').value='complete';
  element('flow-policy').dispatchEvent(new window.Event('change'));
  assert.match(element('project-step').textContent,/2. Restore → Export/);
  element('automate').click();
  element('automate').click();
  assert.equal(element('flow-policy').value,'review');
  assert.equal(element('automate').checked,true);
  assert.ok(!messages.some(m => m.action === 'run'));
  element('task-run').click();
  assert.deepEqual(messages.at(-1).automation.plan.pending,project.plan.pending);
  assert.equal(element('draft').value,'Keep this draft');
  receive({type:'workflowState',version:1,active:true,env:{model:astra.id},
    workflow:{...project,id:'w',task:'t',stage:'paused',count:1}});
  assert.equal(element('plan-items').hidden,true);
  assert.equal(element('plan-export').hidden,true);
  element('flow-edit').click();
  assert.equal(messages.at(-1).action,'openPlan');
});

test('Guide plan suggestions require a checklist and accept plain or bold labels', async () => {
  const {suggestedPlan} = await import('../media/workflow/workflow.mjs');
  const steps = '- [ ] Check task recovery\n- [ ] Verify milestone commits';
  const numbered = '- [ ] M1 - Check task recovery\n- [ ] M2 - Verify milestone commits';
  assert.equal(suggestedPlan(numbered).pending,numbered);
  assert.deepEqual(suggestedPlan(steps),{pending:steps,title:'',goal:''});
  assert.deepEqual(suggestedPlan('Plan title: Example\nGoal: Sample\n- [ ] One task'),
    {pending:'',title:'',goal:''});
  assert.deepEqual(suggestedPlan('**Plan title:** Workflow refactoring\r\n**Goal**: Simplify coordination.\r\n' + steps),
    {pending:steps,title:'Workflow refactoring',goal:'Simplify coordination.'});
  assert.deepEqual(suggestedPlan('Plan title: ' + 'x'.repeat(101) + '\nGoal: First\nGoal: Second\n' + steps),
    {pending:steps,title:'',goal:''});
  assert.deepEqual(suggestedPlan(steps + '\nPlan title: Unrelated\nGoal: Later'),
    {pending:steps,title:'',goal:''});
});

test('contextual help keeps the underlying dialog, draft and effort intact', async t => {
  const {messages} = await openSidebar(t);
  const draft = element('task-draft');
  draft.value = 'Check the existing plan';
  const effort = element('task-effort');
  effort.add(new Option('High','high'));
  effort.value = 'high';
  const count = messages.length;
  for (const [id,heading] of /** @type {const} */ ([['task','Running a task'],['flow-dialog','Milestones'],['settings','Access and checks'],['handover','Sharing context']])) {
    const parent = element(id);
    parent.showModal();
    const button = parent.querySelector('[data-help]');
    assert.ok(button instanceof window.HTMLButtonElement);
    button.click();
    const help = element('help');
    assert.ok(help.open);
    assert.equal(help.querySelector('section:not([hidden]) h3')?.textContent,heading);
    element('close-help').click();
    assert.ok(parent.open && !help.open);
    parent.close();
  }
  assert.equal(draft.value,'Check the existing plan');
  assert.equal(effort.value,'high');
  assert.equal(messages.length,count);
});

test('Workflow usage groups retries and distinguishes absent and reset account readings',async t => {
  const {receive,change} = await openSidebar(t);
  const end = Date.now(), reset = Math.floor(end/1000)+3600;
  const rows = Array.from({length:6},(_,i)=>({
    id:String(i),workflow:'plan',session:'s',step:i<4 ? 1 : 2,total:10,
    start:end-100+i,end:end-90+i,kind:i%2 ? 'chat':'codex',automatic:!!(i%2),
    weekly:{used:10+i,reset},planComplete:i===5,
  }));
  element('show-usage').click();
  const render = () => {
    receive({type:'usageState',session:'s',persist:false,rows});
    return element('measurements').textContent;
  };
  change(element('report'),'workflows');
  assert.match(render(),/Completed plan · 10% → 15%/);
  assert.match(render(),/M1 · 10% → 13% .*Tokens 40/);
  rows[5].weekly.reset++;
  assert.match(render(),/M2 · Weekly readings not comparable/);
  assert.match(render(),/Completed plan · Weekly readings not comparable/);
  Reflect.deleteProperty(rows[0],'weekly');
  assert.match(render(),/M1 · Weekly change unavailable/);
});
