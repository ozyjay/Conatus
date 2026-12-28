import { byId as element } from '../media/sidebar.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

test('the conversation has its own scroll area above the composer', async t => {
  const [html, css] = await Promise.all([
    readFile(new URL('../media/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../media/style.css', import.meta.url), 'utf8'),
  ]);
  const { window } = new JSDOM(html);
  t.after(() => window.close());
  const style = window.document.createElement('style');
  style.textContent = css;
  window.document.head.append(style);
  const conversation = window.document.getElementById('conversation');
  assert.ok(conversation);
  assert.equal(window.getComputedStyle(conversation).overflow, 'auto');
});

test('automatic mode advice leaves Send on the selected route until the user switches', async t => {
  const {messages, receive, element, edit, state, sol} = await openSidebar(t, {chatgptTrigger:'manual'});
  t.mock.timers.enable({apis:['setTimeout']});
  receive({type:'codexState', model:sol, entries:[], loading:false});
  const draft = 'Reproduce the retry failure';
  edit(draft);
  t.mock.timers.tick(1000);
  assert.equal(messages.some(message => message.type === 'modeCheckRequest'), false);

  receive({...state, modeChecker:{provider:'ollama',model:'local'}});
  t.mock.timers.tick(1000);
  const modeRequest = () => {
    const request = messages.findLast(message => message.type === 'modeCheckRequest');
    assert.ok(request);
    return request;
  };
  const reply = request => receive({
    ...request, type:'modeCheckResult', suggestion:{mode:'codex',reason:'Reproduction needs repository work.'},
  });
  const submit = () => element('composer').dispatchEvent(new window.Event('submit'));
  const initial = modeRequest();
  assert.equal(initial.mode, 'chat');
  assert.equal(messages.some(message => message.type === 'assessmentRequest'), false);
  submit();
  const guide = messages.findLast(message => message.type === 'chatSend');
  assert.equal(guide?.draft, draft);
  reply(initial);
  assert.equal(element('effort-check').textContent, 'Check draft');
  receive({type:'submission', requestId:guide?.requestId, accepted:false});

  t.mock.timers.tick(1000);
  const stale = modeRequest();
  edit(draft + ' with a regression test');
  reply(stale);
  assert.equal(element('effort-check').textContent, 'Checking mode…');
  t.mock.timers.tick(1000);
  reply(modeRequest());
  assert.equal(element('effort-check').textContent, 'Suggest Work');
  assert.match(element('route-label').textContent ?? '', /^Sends to ChatGPT/);
  element('effort-check').click();
  assert.equal(element('mode-check-reason').textContent, 'Reproduction needs repository work.');
  assert.equal(element('check-effort').hidden, false);
  element('apply-mode').click();
  assert.equal(element('draft').value, draft + ' with a regression test');
  assert.match(element('route-label').textContent ?? '', /^Sends to Codex/);
  assert.equal(messages.some(message => message.type === 'assessmentRequest'), false);
  submit();
  const work = messages.findLast(message => message.type === 'codexSend');
  assert.equal(work?.draft, draft + ' with a regression test');
  assert.equal(work?.effort, sol.defaultEffort);
});

test('a Work priority question skips Work assessment when the shared conversation supplies the next step', async t => {
  const {messages, receive, element, edit, sol} = await openSidebar(t,
    {chatgptTrigger:'manual', checkOnEnter:true}, {mode:'codex'});
  const streamId = 'project';
  receive({type:'chatState', streamId, entries:[]});
  receive({type:'codexState', streamId, model:sol, loading:false, entries:[{
    status:'completed', draft:'Build the prototype.', reply:'The next milestone is the source register.', startedAt:1,
  }]});
  const question = "Okay what's next to implement?";
  const chip = element('effort-check');
  edit('Implement the next milestone.');
  assert.equal(chip.textContent, 'Check draft');
  edit(question);
  assert.equal(chip.textContent, 'Suggest Guide');
  assert.match(element('route-label').textContent ?? '', /^Sends to Codex/);
  element('draft').dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', cancelable:true}));
  assert.equal(element('effort-title').textContent, 'Cona suggests Guide');
  assert.equal(element('effort-summary').hidden, true);
  assert.match(element('mode-check-reason').textContent ?? '', /recent conversation identifies a next step/);
  assert.equal(messages.some(message => ['assessmentRequest','modeCheckRequest','codexSend'].includes(message.type)), false);

  element('switch-and-check').click();
  assert.equal(element('draft').value, question);
  assert.match(element('route-label').textContent ?? '', /^Sends to ChatGPT/);
  const requests = messages.filter(message => message.type === 'assessmentRequest');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].mode, 'chat');
  assert.equal(requests[0].draft, question);
  edit('');
});

test('mode detection runs before automatic effort checks and can be overridden for the current draft', async t => {
  const {messages, receive, element, edit, state, sol} = await openSidebar(t, {chatgptTrigger:'automatic'}, {mode:'codex'});
  t.mock.timers.enable({apis:['setTimeout']});
  receive({type:'codexState', model:sol, loading:false, entries:[]});
  receive({...state, modeChecker:{provider:'ollama',model:'local'}});
  const chip = element('effort-check');
  const efforts = () => messages.filter(message => message.type === 'assessmentRequest');
  const draft = "What's next to implement?";
  edit(draft);
  t.mock.timers.tick(1000);
  const first = messages.findLast(message => message.type === 'modeCheckRequest');
  assert.ok(first);
  assert.equal(first.mode, 'codex');
  assert.equal(chip.textContent, 'Checking mode…');
  assert.equal(efforts().length, 0);
  receive({...first, type:'modeCheckResult', suggestion:{mode:'chat',reason:'The draft asks about priorities.'}});
  t.mock.timers.tick(1500);
  assert.equal(chip.textContent, 'Suggest Guide');
  assert.equal(efforts().length, 0);
  chip.click();
  assert.equal(element('check-effort').textContent, 'Check in Work');
  element('check-effort').click();
  assert.deepEqual(efforts().map(request => [request.mode,request.draft]), [['codex',draft]]);

  const execution = 'Implement the next milestone.';
  edit(execution);
  t.mock.timers.tick(1000);
  const second = messages.findLast(message => message.type === 'modeCheckRequest');
  assert.ok(second && second.requestId !== first.requestId);
  assert.equal(efforts().length, 1);
  receive({...second, type:'modeCheckResult'});
  assert.deepEqual(efforts().map(request => [request.mode,request.draft]), [['codex',draft],['codex',execution]]);
  edit('');
});

test('automatic checks reuse pending and completed advice for cosmetic prose changes', async t => {
  const {messages, receive, element, edit, state, astra} = await openSidebar(t, {chatgptTrigger:'automatic'});
  t.mock.timers.enable({apis:['setTimeout']});
  receive({...state, modeChecker:{provider:'ollama',model:'local'}});
  const requests = type => messages.filter(message => message.type === type);

  edit('Explain the retry policy.');
  t.mock.timers.tick(700);
  edit('explain  the retry policy.');
  t.mock.timers.tick(300);
  const [mode] = requests('modeCheckRequest');
  assert.equal(mode.draft, 'explain  the retry policy.');
  edit('Explain the  retry policy.');
  assert.equal(requests('assessmentCancel').length, 0);
  receive({...mode, type:'modeCheckResult'});
  const [effort] = requests('assessmentRequest');
  assert.equal(effort.draft, 'Explain the  retry policy.');

  edit('EXPLAIN THE RETRY POLICY.');
  assert.equal(requests('assessmentCancel').length, 0);
  receive({...effort, type:'assessmentResult', result:{advice:{effort:'low', modelId:astra.id}}});
  await Promise.resolve();
  await Promise.resolve();
  const chip = element('effort-check');
  assert.equal(chip.textContent, 'Suggest Low');
  const finalDraft = 'Explain  the retry  policy.';
  edit(finalDraft);
  t.mock.timers.tick(2000);
  assert.equal(chip.textContent, 'Suggest Low');
  assert.equal(requests('modeCheckRequest').length, 1);
  assert.equal(requests('assessmentRequest').length, 1);

  element('composer').dispatchEvent(new window.Event('submit'));
  const [send] = requests('chatSend');
  assert.equal(send.draft, finalDraft);
  assert.equal(send.effort, astra.defaultEffort);
  edit('Explain   the retry  policy.');
  receive({type:'submission', requestId:send.requestId, accepted:true});
  assert.equal(element('draft').value, 'Explain   the retry  policy.');
  edit('');
});

test('mode advice stays applicable after cosmetic edits and rejects stale literal edits', async t => {
  const {messages, receive, element, edit, state} = await openSidebar(t, {chatgptTrigger:'automatic'});
  t.mock.timers.enable({apis:['setTimeout']});
  receive({...state, modeChecker:{provider:'ollama',model:'local'}});
  const modeRequests = () => messages.filter(message => message.type === 'modeCheckRequest');
  const chip = element('effort-check');
  edit('Reproduce the retry failure.');
  t.mock.timers.tick(1000);
  receive({...modeRequests()[0], type:'modeCheckResult', suggestion:{mode:'codex',reason:'Inspect the workspace.'}});
  edit('Reproduce  the retry failure.');
  t.mock.timers.tick(1000);
  assert.equal(chip.textContent, 'Suggest Work');
  assert.equal(modeRequests().length, 1);

  edit('Reproduce the retry failure in `Retry.ts`.');
  t.mock.timers.tick(1000);
  const pending = modeRequests().at(-1);
  edit('Reproduce the retry failure in `retry.ts`.');
  assert.ok(messages.some(message => message.type === 'assessmentCancel' && message.checkId === pending.checkId));
  receive({...pending, type:'modeCheckResult', suggestion:{mode:'codex',reason:'Stale.'}});
  assert.equal(chip.textContent, 'Checking mode…');
  t.mock.timers.tick(1000);
  assert.equal(modeRequests().at(-1).draft, 'Reproduce the retry failure in `retry.ts`.');
  edit('');
});

test('Switch and check waits for Work and checks the unchanged draft once', async t => {
  const {messages, receive, element, edit, state, sol} = await openSidebar(t, {chatgptTrigger:'manual'});
  t.mock.timers.enable({apis:['setTimeout']});
  receive({...state, modeChecker:{provider:'ollama',model:'local'}});
  const draft = 'Reproduce the retry failure';
  edit(draft);
  t.mock.timers.tick(1000);
  const modeCheck = messages.findLast(message => message.type === 'modeCheckRequest');
  receive({...modeCheck, type:'modeCheckResult', suggestion:{mode:'codex',reason:'Reproduction needs repository work.'}});
  element('effort-check').click();
  assert.equal(element('switch-and-check').hidden, false);
  element('switch-and-check').click();
  assert.equal(element('draft').value, draft);
  assert.equal(messages.some(message => message.type === 'assessmentRequest'), false);

  const work = {type:'codexState', model:sol, entries:[], loading:false};
  receive(work);
  receive(work);
  const requests = messages.filter(message => message.type === 'assessmentRequest');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].mode, 'codex');
  assert.equal(requests[0].draft, draft);
  assert.equal(requests[0].trigger, 'manual');
  assert.equal(messages.some(message => message.type === 'codexSend'), false);
  receive({type:'assessmentResult', requestId:requests[0].requestId, result:{advice:{effort:'high'}}});
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(element('effort-check').textContent, 'Suggest High');
  assert.equal(element('effort').value, sol.defaultEffort);
});

async function openSidebar(t, preferences = {}, saved = {}, modelFirst = false) {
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
    chatModelPreference: astra.id,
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
  if (modelFirst) receive({ ...state });
  receive({ type: 'composerPreferences', preferences });
  if (!modelFirst) receive({ ...state });
  const edit = value => {
    element('draft').value = value;
    element('draft').dispatchEvent(new window.Event('input'));
  };
  return { messages, receive, element, change, edit, astra, sol, mini, state };
}

test('Work approval shows the full command and sends exactly one direct decision', async t => {
  const {messages,receive,element} = await openSidebar(t);
  const command = 'first line\nsecond line';
  receive({type:'workRequest',request:{id:'approval-id',kind:'approval',title:'Allow this command?',sections:[
    {label:'Reason',text:'Review this <command>.'},{label:'Command',text:command,code:true},
  ],options:[{label:'Decline',decision:'decline'},{label:'Allow once',decision:'accept'},
    {label:'Allow for this session',decision:'acceptForSession',detail:'Remember this approval until the Codex session ends.'},
    {label:'Allow all for this task',decision:'allowAllForTurn',detail:'Automatically approve eligible commands and file changes until this Work task ends.'},
    {label:'Always allow this command pattern',decision:'persistCommand',advanced:true,
      detail:'Saves this command prefix in Codex for future sessions.',rule:'"xcodebuild" "-list"'}]}});
  const card = element('work-request');
  assert.equal(card.hidden,false);
  assert.equal(card.querySelector('pre')?.textContent,command);
  assert.equal(card.querySelector('command'),null);
  const more = card.querySelector('details');
  assert.equal(more?.open,false);
  assert.equal(more?.querySelector('pre')?.textContent,'"xcodebuild" "-list"');
  const buttons = [...element('work-request-actions').querySelectorAll('button')];
  assert.deepEqual(buttons.map(button => button.textContent), ['Decline','Allow once','Allow for this session','Allow all for this task']);
  const allow = buttons[3];
  assert.match(allow.title,/until this Work task ends/);
  allow.click();
  allow.click();
  assert.deepEqual(messages.filter(message=>message.type==='workRequestResponse'),[
    {type:'workRequestResponse',id:'approval-id',response:{decision:'allowAllForTurn'}},
  ]);
  receive({type:'workRequest',request:null});
  assert.equal(card.hidden,true);
});

test('Work questions show options, accept a custom answer and clear fields after cancellation', async t => {
  const {messages,receive,element} = await openSidebar(t);
  const request = {id:'question-id',kind:'question',title:'Codex has questions',questions:[
    {header:'Format',question:'Which format?',other:true,options:[{label:'Text',description:'Write a short note.'}]},
    {header:'Private value',question:'What secret should I use?',secret:true,options:[]},
  ]};
  receive({type:'workRequest',request});
  const card = element('work-request');
  const [known,other,password] = card.querySelectorAll('input');
  const answer = card.querySelector('textarea');
  assert.ok(answer && password);
  assert.equal(password.type,'password');
  assert.equal(known.checked,false);
  assert.equal(answer.hidden,true);
  assert.match(card.textContent ?? '',/Write a short note/);
  other.click();
  assert.equal(answer.hidden,false);
  answer.value = 'Custom answer';
  password.value = 'test-secret';
  card.dispatchEvent(new window.Event('submit',{cancelable:true}));
  assert.deepEqual(messages.at(-1),{type:'workRequestResponse',id:'question-id',response:{answers:['Custom answer','test-secret']}});
  receive({type:'workRequest',request:null});
  receive({type:'workRequest',request:{...request,id:'next'}});
  assert.equal(card.querySelectorAll('input')[2]?.value,'');
  card.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.deepEqual(messages.at(-1),{type:'workRequestResponse',id:'next',response:null});
});

test('the opt-in Enter shortcut reviews and applies an exact pair before a separate Send', async t => {
  const {messages, receive, element, edit, mini} = await openSidebar(t);
  const draft = element('draft');
  const pressEnter = (options = {}) => draft.dispatchEvent(
    new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, ...options}));
  edit('Rename the Retry button to Try again.');
  assert.equal(pressEnter(), true);
  assert.equal(messages.some(message => message.type === 'assessmentRequest'), false);
  element('check-on-enter').click();
  assert.deepEqual(messages.at(-1), {type:'composerPreference', key:'checkOnEnter', value:true});
  for (const options of [{shiftKey:true}, {isComposing:true}]) assert.equal(pressEnter(options), true);
  assert.equal(pressEnter(), false);
  const check = messages.at(-1);
  assert.equal(check.type, 'assessmentRequest');
  assert.equal(pressEnter({repeat:true}), false);
  assert.equal(messages.at(-1), check);
  assert.equal(element('effort').value, 'medium');
  receive({type:'assessmentResult', requestId:check.requestId, result:{advice:{
    modelId:mini.id, effort:'low', purpose:'Change copy.', work:'Rename a button.',
  }}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('effort-details').hidden, false);
  assert.equal(element('effort-title').textContent, 'Selected ' + mini.name + ' · Low');
  assert.equal(element('effort').value, 'low');
  assert.equal(draft.value, 'Rename the Retry button to Try again.');
  assert.equal(messages.some(message => message.type === 'chatSend'), false);
  element('send').click();
  assert.deepEqual([messages.at(-1).type, messages.at(-1).modelId, messages.at(-1).effort], ['chatSend', mini.id, 'low']);
});

test('Guide can apply an installed Ollama candidate with its native thinking setting', async t => {
  const {messages, receive, element, edit, state} = await openSidebar(t, {selection:'manual'});
  const current = {id:'ollama/gemma4:12b', name:'gemma4:12b', efforts:['off','on'], defaultEffort:'on'};
  const alternate = {...current, id:'ollama/gemma4:26b', name:'gemma4:26b'};
  receive({type:'chatState', ollama:current.name, entries:[]});
  receive({...state, chatModel:current, ollama:current.name, modelOptions:[], candidateModels:[current,alternate],
    localProvider:'ollama', modelId:current.name, model:current.name});
  assert.deepEqual([...element('effort').options].map(option => option.text), ['Thinking off','Thinking on']);
  edit('Find out why jobs sometimes run twice after a restart.');
  element('effort-check').click();
  const check = messages.at(-1);
  assert.equal(check.type, 'assessmentRequest');
  receive({type:'assessmentResult', requestId:check.requestId, result:{advice:{modelId:alternate.id, effort:'on'}}});
  await Promise.resolve();
  element('effort-check').click();
  element('apply-effort').click();
  assert.match(element('route-label').textContent, /Sends to Ollama · gemma4:26b/);
  assert.doesNotMatch(element('route-label').textContent, /12b/);
  assert.match(element('send').title, /26b · Thinking on/);
  element('send').click();
  assert.deepEqual([messages.at(-1).type, messages.at(-1).modelId, messages.at(-1).effort],
    ['chatSend', alternate.id, 'on']);
});

test('Enter opens a clarification and never applies a late or superseded recommendation', async t => {
  const {messages, receive, element, change, edit, astra, mini} = await openSidebar(t, {checkOnEnter:true});
  const work = {type:'codexState', model:astra, candidateModels:[astra, mini], entries:[]};
  receive(work);
  /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="mode"][value="codex"]'))?.click();
  const pressEnter = () => {
    element('draft').dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', cancelable:true}));
    assert.equal(messages.at(-1).type, 'assessmentRequest');
    return messages.at(-1).requestId;
  };
  const result = (requestId, advice) => receive({type:'assessmentResult', requestId, result:{advice}});
  const recommend = {modelId:mini.id, effort:'low'};
  const flush = () => new Promise(resolve => setImmediate(resolve));
  edit('Improve the queue worker.');
  result(pressEnter(), {question:'Which outcome should take priority?'});
  await flush();
  assert.equal(element('effort-question').textContent, 'Which outcome should take priority?');
  assert.equal(element('effort-details').hidden, false);
  assert.equal(element('effort').value, 'medium');

  edit('Rename the Retry button to Try again.');
  const previous = pressEnter();
  edit('Rename the Retry button to Run again.');
  result(previous, recommend);
  await flush();
  assert.equal(element('effort-details').hidden, true);
  assert.equal(element('effort').value, 'medium');

  const previousModel = pressEnter();
  change(element('codex-model'), mini.id);
  receive({...work, model:mini, modelPreference:mini.id});
  result(previousModel, recommend);
  await flush();
  assert.equal(element('effort-details').hidden, true);
  assert.equal(element('effort').value, 'low');

  receive({...work, modelPreference:astra.id});
  const pending = pressEnter();
  element('send').click();
  const turn = messages.at(-1);
  assert.deepEqual([turn.type, turn.modelId, turn.effort], ['codexSend', astra.id, 'medium']);
  receive({type:'submission', requestId:turn.requestId, accepted:false});
  result(pending, recommend);
  await flush();
  assert.equal(element('effort-details').hidden, true);
  assert.equal(element('effort').value, 'medium');
});

test('pasted images preview, survive rejection and go only to the selected send route', async t => {
  const {messages, receive, element, edit} = await openSidebar(t);
  receive({ type:'codexState', model:{id:'work', name:'Work model', efforts:['high'], defaultEffort:'high'}, entries:[] });
  const draft = element('draft');
  const preview = element('pasted-images');
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAarVyFEAAAAASUVORK5CYII=', 'base64'));
  async function pasteImage() {
    const event = new window.Event('paste', {cancelable:true});
    Object.defineProperty(event, 'clipboardData', {value:{files:[new window.File([png], 'screenshot.png', {type:'image/png'})]}});
    assert.equal(draft.dispatchEvent(event), false);
    await new Promise(resolve => {
      const observer = new window.MutationObserver(() => {
        observer.disconnect();
        resolve(undefined);
      });
      observer.observe(preview, {childList:true});
    });
  }
  edit('What is wrong here?');
  element('effort-check').click();
  const check = messages.findLast(message => message.type === 'assessmentRequest');
  assert.ok(check);
  await pasteImage();
  receive({type:'assessmentResult', requestId:check.requestId, result:{advice:{effort:'low', purpose:'Explain'}}});
  await Promise.resolve();
  assert.equal(element('effort-check').hidden, true);
  assert.equal(draft.value, 'What is wrong here?');
  const image = preview.querySelector('img')?.src;
  assert.match(image ?? '', /^data:image\/png;base64,/);
  element('composer').dispatchEvent(new window.Event('submit'));
  const guide = messages.findLast(message => message.type === 'chatSend');
  assert.deepEqual(guide?.images, [image]);
  assert.equal(guide?.effort, 'medium');
  receive({type:'submission', requestId:guide?.requestId, accepted:false});
  assert.equal(preview.querySelectorAll('img').length, 1);
  preview.querySelector('button')?.click();
  assert.equal(preview.hidden, true);
  assert.equal(draft.value, 'What is wrong here?');

  edit('');
  await pasteImage();
  /** @type {HTMLInputElement | null} */ (document.querySelector('[name="mode"][value="codex"]'))?.click();
  element('composer').dispatchEvent(new window.Event('submit'));
  const work = messages.findLast(message => message.type === 'codexSend');
  assert.deepEqual(work?.images, [image]);
  assert.equal(work?.draft, '');
  assert.equal(work?.effort, 'high');
  await pasteImage();
  receive({type:'submission', requestId:work?.requestId, accepted:true});
  assert.equal(preview.querySelectorAll('img').length, 1);
});

test('an automatic Guide check names the reply model when it recommends keeping it', async t => {
  const { messages, receive, element, edit, astra, state } = await openSidebar(t, { chatgptTrigger: 'automatic' });
  const luna = { id: 'gpt-6-luna', name: 'GPT-6 Luna' };
  receive({ ...state, modelId: luna.id, model: luna.name });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  edit('Summarise these notes in two sentences.');
  t.mock.timers.tick(1000);
  const check = messages.at(-1);
  assert.equal(check.type, 'assessmentRequest');
  assert.equal(check.trigger, 'automatic');
  receive({ type: 'assessmentResult', requestId: check.requestId, result: {
    requestedModel: luna, responseModel: luna.id,
    advice: { modelId: astra.id, effort: 'low', purpose: 'Summarise the notes.',
      work: 'Condense the main points.', factors: ['Two sentences from supplied notes'],
      reason: 'Astra can summarise the supplied notes, and Low is enough for a two-sentence reply.' },
  } });
  await Promise.resolve();
  const chip = element('effort-check');
  assert.equal(chip.textContent, 'Suggest Low');
  assert.equal(chip.getAttribute('aria-label'), 'Suggest ' + astra.name + ' · Low.');
  chip.click();
  assert.equal(element('effort-title').textContent, 'Cona suggests ' + astra.name + ' · Low');
  assert.equal(element('effort-model-used').textContent, 'Checked by ' + luna.name);
  assert.equal(element('apply-effort').textContent, 'Use ' + astra.name + ' · Low');
  assert.match(element('effort-summary').textContent, /Why this model and effortAstra can summarise the supplied notes, and Low is enough for a two-sentence reply\./);
  assert.match(element('effort-summary').textContent, /Two sentences from supplied notes/);
});

test('Guide sends the recommended reply model and effort only after applying them', async t => {
  const {messages, receive, element, edit, astra, sol, mini, state} = await openSidebar(t);
  receive({...state, modelPreference:sol.id, modelId:sol.id, model:sol.name});
  edit('Draft a two-sentence update from these three completed milestones.');
  const chip = element('effort-check');
  chip.click();
  const check = messages.at(-1);
  assert.equal(check.type, 'assessmentRequest');
  assert.equal(check.mode, 'chat');
  receive({type:'assessmentResult', requestId:check.requestId, result:{
    requestedModel:sol, responseModel:sol.id,
    advice:{modelId:mini.id, effort:'low', purpose:'Share a short update.', work:'Summarise the milestones.',
      reason:'The mini model at Low suits the short update.', factors:['Three supplied milestones']},
  }});
  await Promise.resolve();
  assert.equal(chip.textContent, 'Suggest model');
  assert.match(chip.getAttribute('aria-label') ?? '', /GPT-5.4 mini · Low/);
  chip.click();
  assert.match(element('effort-details').textContent ?? '', /The mini model at Low suits the short update/);
  assert.equal(element('effort-model-used').textContent, 'Checked by ' + sol.name);
  assert.match(element('effort-summary').textContent ?? '', /Current reply modelGPT-6.3 Astra/);
  assert.equal(element('apply-effort').textContent, 'Use ' + mini.name + ' · Low');

  const send = element('send');
  send.click();
  const beforeApply = messages.at(-1);
  assert.equal(beforeApply.type, 'chatSend');
  assert.equal(beforeApply.modelId, astra.id);
  assert.equal(beforeApply.effort, 'medium');
  receive({type:'submission', requestId:beforeApply.requestId, accepted:false});

  element('apply-effort').click();
  assert.match(element('route-label').textContent, /GPT-5.4 mini/);
  assert.equal(element('chat-model').value, mini.id);
  assert.ok(!messages.some(message => message.type === 'chatModel'));
  send.click();
  const applied = messages.at(-1);
  assert.equal(applied.type, 'chatSend');
  assert.equal(applied.modelId, mini.id);
  assert.equal(applied.baseModelId, astra.id);
  assert.equal(applied.effort, 'low');
  receive({type:'submission', requestId:applied.requestId, accepted:true});
  assert.doesNotMatch(element('route-label').textContent, /GPT-5.4 mini/);
  assert.equal(element('chat-model').value, astra.id);
  assert.equal(element('effort').value, 'medium');
});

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

test('profile settings override older sidebar state and keep Codex model preferences separate', async t => {
  const { element, messages, change, receive, sol, astra, mini, state } = await openSidebar(t, {
    selection: 'manual', chat: 'high', 'codex.gpt-6.2-sol': 'low', localTrigger: 'manual',
  }, { selections: { chat: 'low' }, effortSelection: 'recommendations', assessmentTriggers: { chatgpt: 'automatic' } }, true);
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
  assert.equal(element('assessment-source').textContent, 'Effort Check · Local rules');
  assert.match(element('assessment-capabilities').textContent ?? '', /effort and response length for your current Guide model/);
  assert.match(element('assessment-capabilities').textContent ?? '', /Model checks can suggest a different reply model/);
  assert.equal(button.hidden, false);
  button.click();
  assert.deepEqual(messages.at(-1), { type: 'chooseApple' });
  const model = 'Apple Foundation Models';
  receive({ ...rules, enabled: true, localProvider: 'apple', model, modelId: model });
  assert.equal(element('assessment-source').textContent, 'Effort Check · Apple Foundation Models');
  assert.match(element('assessment-capabilities').textContent ?? '', /recent turns on this device/);
  assert.equal(element('assessment-toggle').textContent, 'Use local rules');
  assert.equal(element('assessment-usage').hidden, true);
  assert.equal(element('assessment-model-field').hidden, true);
  assert.equal(element('compare-checkers').hidden, true);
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

test('switching to local rules in Settings keeps earlier Work context for a short follow-up', async t => {
  const {messages,receive,element,edit,sol,state} = await openSidebar(t,{localTrigger:'manual'},{mode:'codex'});
  receive({type:'chatState',streamId:'conversation',entries:[],busy:false});
  receive({type:'codexState',streamId:'conversation',model:sol,entries:[],busy:false,earlierWork:[
    {startedAt:1,entry:{id:'earlier',status:'completed',draft:'What should we do?',reply:'Investigate the intermittent job failure.'}},
  ]});
  edit('Proceed!');
  element('effort-check').click();
  const before = messages.at(-1);
  assert.equal(before.type,'assessmentRequest');
  element('open-settings').click();
  element('assessment-toggle').click();
  assert.equal(messages.at(-1).type,'assessmentDisable');
  receive({...state,enabled:false});
  assert.ok(messages.some(message => message.type === 'assessmentCancel' && message.requestId === before.requestId));
  element('close-settings').click();
  element('effort-check').click();
  await Promise.resolve();
  assert.equal(element('draft').value,'Proceed!');
  const chip = element('effort-check');
  assert.equal(chip.textContent,'Suggest High');
  assert.equal(chip.getAttribute('aria-label'), 'Suggest ' + sol.name + ' · High.');
  chip.click();
  assert.equal(element('effort-title').textContent, 'Cona suggests ' + sol.name + ' · High');
  assert.equal(element('apply-effort').textContent, 'Use ' + sol.name + ' · High');
  assert.match(element('effort-model-used').textContent ?? '', /Checked using local rules/);
  assert.equal(element('effort').value,sol.defaultEffort);
});

test('the sidebar independently switches Chat replies and Effort Check models', async t => {
  const { messages, receive, element, change, astra, sol, mini, state } = await openSidebar(t);
  const checker = element('assessment-model');
  const replyModel = element('chat-model');
  assert.match(checker.labels[0].textContent, /Effort Check model/);
  assert.equal(element('compare-checkers').hidden, false);
  element('compare-checkers').click();
  assert.deepEqual(messages.at(-1), {type:'compareCheckers'});
  assert.match(replyModel.labels[0].textContent, /Guide reply model/);
  assert.equal(replyModel.options[0].textContent, 'Automatic (' + astra.name + ')');
  assert.equal(replyModel.value, astra.id);
  assert.equal(checker.value, astra.id);
  assert.equal(element('assessment-source').textContent, 'Effort Check · ChatGPT · GPT-6.3 Astra');
  assert.match(element('assessment-capabilities').textContent ?? '', /draft, attachments and recent turns/);
  assert.match(element('assessment-capabilities').textContent ?? '', /different reply model/);
  assert.equal(element('effort').hidden, true);
  change(element('effort-selection'), 'manual');
  assert.equal(element('effort').hidden, false);
  change(element('effort-selection'), 'recommendations');
  assert.equal(element('effort').hidden, true);
  element('conversation-history').click();
  assert.deepEqual(messages.at(-1), { type: 'conversationHistory' });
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
  assert.equal(element('assessment-source').textContent, 'Effort Check · ChatGPT · GPT-6.2 Sol');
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
  receive({ ...switched, chatModel: mini, chatModelPreference: mini.id });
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
  receive({ ...state, chatModel: mini, chatModelPreference: mini.id });
  assert.equal(element('assessment-source').textContent, 'Effort Check · ChatGPT · GPT-6.3 Astra');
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
  chip.click();
  assert.equal(element('effort-title').textContent, 'Cona suggests ' + sol.name + ' · Low');
  assert.match(element('effort-model-used').textContent ?? '', /Checked by GPT-6.3 Astra/);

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

test('Guide and Work share the same conversation and preserve the draft on route changes', async t => {
  const { receive, messages, edit, element, astra } = await openSidebar(t);
  const entries = [{ status: 'completed', draft: 'Design', reply: 'A ledger' }];
  receive({ type: 'chatState', entries, busy: false });
  receive({ type: 'codexState', entries, model: astra, busy: false });
  edit('Keep this draft');
  const modes = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[name=mode]'));
  assert.deepEqual(Array.from(modes, m => m.value), ['chat','codex']);
  modes[1].click();
  assert.equal(element('send').getAttribute('aria-label'), 'Send to Codex');
  assert.equal(element('turns').children.length, 2);
  modes[0].click();
  assert.equal(element('draft').value, 'Keep this draft');
  assert.equal(element('turns').children.length, 2);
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
  const { messages, receive, element, edit, change, state, astra, mini } = await openSidebar(t, { chat: 'high' });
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
  receive({ ...state, chatModel: mini, chatModelPreference: mini.id });
  assert.equal(send.disabled, true);
  receive({ type: 'chatModelSelected' });
  receive({ type: 'assessmentResult', requestId: check.requestId, result: { advice: { effort: 'high' } } });
  await Promise.resolve();
  assert.equal(replyModel.disabled, false);
  assert.equal(continueReply.disabled, false);
  assert.equal(chip.textContent, 'Check draft');
  assert.deepEqual([...element('effort').options].map(option => option.value), ['low']);
  const unavailable = { ...state, chatModelPreference: mini.id, modelOptions: [astra] };
  receive(unavailable);
  assert.equal(replyModel.selectedOptions[0].disabled, true);
  assert.match(replyModel.selectedOptions[0].textContent, /Saved model unavailable · Using GPT-6.3 Astra/);
  receive({ ...state, chatModel: mini, chatModelPreference: mini.id });
  assert.equal(replyModel.selectedOptions[0].disabled, false);
  chip.click();
  const pinnedCheck = messages.at(-1);
  change(replyModel, '');
  assert.deepEqual(messages.at(-2), { type: 'assessmentCancel', requestId: pinnedCheck.requestId, checkId: pinnedCheck.checkId });
  assert.deepEqual(messages.at(-1), { type: 'chatModel', id: '' });
  receive({ ...state, chatModelPreference: '' });
  receive({ type: 'chatModelSelected' });
  receive({ type: 'assessmentResult', requestId: pinnedCheck.requestId, result: { advice: { effort: 'low' } } });
  await Promise.resolve();
  assert.equal(replyModel.value, '');
  assert.equal(chip.textContent, 'Check draft');
  chip.click();
  assert.equal(chip.textContent, 'Checking…');
  send.click();
  assert.deepEqual(messages.at(-1), {
    type: 'chatSend', modelId: astra.id, requestId: messages.at(-1).requestId,
    draft: 'Updated next question', effort: 'high',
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

test('Guide displays the automatic file permission and completed changes on the turn', async t => {
  const {messages,receive,element} = await openSidebar(t);
  const state = {type:'chatState', entries:[], root:'/project', workspaceAvailable:true};
  receive({...state,access:{web:false,files:false}});
  const automatic = element('automatic-file-changes');
  assert.equal(automatic.disabled,true);
  receive({...state,access:{web:false,files:true}});
  assert.equal(automatic.disabled,false);
  automatic.click();
  assert.deepEqual(messages.at(-1),{type:'chatAccess', web:false, root:'/project', automaticFileChanges:true});
  receive({...state,access:{web:false,files:true,automaticFileChanges:true}, entries:[{
    draft:'Update the report.', reply:'', status:'failed',
    fileChanges:[{action:'update',path:'report.md'},{action:'delete',path:'draft.md'}],
  }]});
  assert.match(element('route-label').textContent,/Automatic file changes/);
  assert.match(document.querySelector('.guide-file-changes')?.textContent ?? '',
    /Workspace changes · 2Updated · report\.mdMoved to Trash · draft\.md/);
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
  assert.equal(element('effort-title').textContent, 'Cona suggests ' + astra.name + ' · High');
  assert.equal(element('effort').value, 'medium');
  chip.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(element('effort-details').hidden,true);
  assert.equal(document.activeElement,chip);
  const entries = [{draft:'Question',reply:'Reply',status:'completed',effort:'medium'}];
  receive({type:'chatState',entries,busy:false,access:{web:true,files:false}});
  assert.equal(document.querySelector('.turn-meta')?.textContent,'Guide · ChatGPT · Medium');
  receive({type:'chatState',entries:[{...entries[0],modelId:'guide-model',responseLength:'detailed'}],busy:false,access:{web:true,files:false}});
  assert.equal(document.querySelector('.turn-meta')?.textContent,'Guide · ChatGPT · guide-model · Medium · Detailed');
  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  const work = {draft:'Task',reply:'Working',status:'inProgress',modelId:'work-model',effort:'high'};
  receive({type:'codexState',model:astra,entries:[work],busy:true});
  assert.equal(document.querySelectorAll('.turn-meta')[1]?.textContent,'Work · Running · work-model · High');
  receive({type:'codexState',model:astra,entries:[{...work,status:'completed'}],busy:false});
  assert.equal(document.querySelectorAll('.turn-meta')[1]?.textContent,'Work · Codex · work-model · High');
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
  receive({type:'chatState',ollama,access:{web:false,files:true},workspaceAvailable:true,
    entries:[{draft:'Question',reply:'Reply',status:'completed',effort:'low',modelId:'ollama/'+ollama,ollama,responseLength:'concise'}]});
  assert.match(element('route-label').textContent,/Ollama · example:local/);
  assert.equal(document.querySelector('.turn-meta')?.textContent,'Guide · Ollama · example:local · Low · Concise');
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
  const task = {id:'task',index:0,state:'completed',summary:'2 files'};
  receive({type:'chatState',entries:[entry],tasks:[task],busy:false});
  const card = document.querySelector('.task-card');
  assert.match(card?.textContent ?? '',/2 files/);
  assert.doesNotMatch(card?.textContent ?? '',/Review Work results/);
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

test('Guide planning and direct Work share a conversation without a task review', async t => {
  const {messages,receive,edit,astra,mini} = await openSidebar(t, {selection:'manual'});
  const plan = '- [ ] M1 - Document retry behaviour\n- [ ] M2 - Verify queued jobs';
  receive({type:'chatState',entries:[{draft:'Plan this work',reply:plan,status:'completed',proposal:true}],busy:false});
  receive({type:'codexState',model:mini,entries:[],busy:false});
  assert.match(element('turns').textContent,/Document retry behaviour/);
  assert.equal(document.querySelector('#task, #workflow, .review-task'),null);
  edit('Implement the milestones we just discussed.');
  element('effort-check').click();
  const guide = messages.at(-1);
  assert.equal(guide.type,'assessmentRequest');
  assert.equal(guide.mode,'chat');
  /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=codex]')).click();
  assert.equal(element('draft').value,'Implement the milestones we just discussed.');
  assert.deepEqual([...element('effort').options].map(option => option.value),['low']);
  receive({type:'assessmentResult',requestId:guide.requestId,result:{advice:{effort:'high'},requestedModel:astra}});
  element('effort-check').click();
  assert.equal(messages.at(-1).mode,'codex');
  assert.equal(messages.at(-1).type,'assessmentRequest');
  element('send').click();
  assert.equal(messages.at(-1).type,'codexSend');
  assert.equal(messages.at(-1).effort,'low');
  assert.equal(messages.at(-1).modelId,mini.id);
  receive({type:'submission',requestId:messages.at(-1).requestId,accepted:true});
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

test('Work can send a native Plan, implement it or turn it into an editable Goal', async t => {
  const {element,receive,messages,change,edit,sol} = await openSidebar(t, {localTrigger:'onDemand'}, {mode:'codex'});
  const work = {type:'codexState',model:sol,planAvailable:true,goalAvailable:true,conversationRevision:1,busy:false,entries:[]};
  receive(work);
  assert.equal(element('work-controls').hidden,false);
  const behaviour = element('work-behaviour');
  const submit = () => element('composer').dispatchEvent(new window.Event('submit',{cancelable:true}));
  change(behaviour,'plan');
  edit('Plan the migration.');
  submit();
  const planRequest = messages.findLast(message => message.type === 'codexSend');
  assert.equal(planRequest?.workMode,'plan');
  assert.equal(planRequest?.effort,sol.defaultEffort);
  receive({type:'submission',requestId:planRequest?.requestId,accepted:true});
  receive({...work,entries:[{id:'p',status:'completed',workMode:'plan',draft:'Plan the migration.',plan:'Run tests.',reply:'Run tests.'}]});
  assert.equal(element('implement-plan').hidden,false);
  element('plan-to-goal').click();
  assert.equal(behaviour.value,'goal');
  assert.match(element('draft').value,/approved plan/);
  submit();
  const goalRequest = messages.findLast(message => message.type === 'codexSend');
  assert.equal(goalRequest?.workMode,'goal');
  receive({type:'submission',requestId:goalRequest?.requestId,accepted:false});
  assert.match(element('draft').value,/approved plan/);
  edit('');
  element('implement-plan').click();
  const implement = messages.findLast(message => message.type === 'codexSend');
  assert.equal(implement?.workMode,undefined);
  assert.match(implement?.draft,/Implement the approved plan/);
  receive({type:'submission',requestId:implement?.requestId,accepted:true});
  receive({...work,goal:{threadId:'t',objective:'Verify the migration',status:'active'},goalRunning:true});
  assert.equal(element('new-conversation').disabled,true);
  element('pause-goal').click();
  assert.deepEqual(messages.at(-1),{type:'codexGoal',action:'pause',threadId:'t'});
});

test('live usage plots new tokens and tool events, shows rates during reports and holds the completed graphs',async t => {
  const {element,receive,messages,change,sol} = await openSidebar(t);
  const select = element('liveUsage');
  const panel = element('live-rates');
  let now = 1000;
  let tick = () => {};
  t.mock.method(performance,'now',() => now);
  t.mock.method(window,'setInterval',callback => { tick = callback; return 1; });
  const stream = (type,reply,busy=true,usage,actions=0,observed=false) => receive({type,model:sol,busy,
    ...(type === 'codexState' && busy && {taskStatus:'Running a command…'}),
    tokenUsage:usage,tokenUsageObserved:observed,
    ...(type === 'chatState' && {toolCalls:actions}),
    entries:[{id:type,draft:'test',status:busy ? 'inProgress' : 'completed',reply,
      activities:type === 'codexState' ? Array.from({length:actions},(_,i) => ({
        id:'cmd-' + i,kind:'command',status:busy ? 'inProgress' : 'completed',lines:['npm test'],
      })) : []}]});
  stream('chatState','Existing response');
  assert.equal(select.value,'off');
  assert.ok(panel.hidden);
  change(select,'text');
  assert.deepEqual(messages.at(-1),{type:'composerPreference',key:'liveUsage',value:'text'});
  assert.ok(!panel.hidden);
  assert.doesNotMatch(panel.textContent,/tok\/s|avg/);
  assert.equal(panel.querySelector('.rate-counts')?.hasAttribute('hidden'),true);
  assert.equal(panel.querySelector('svg')?.getAttribute('display'),'none');
  stream('codexState','');
  const workUsage = {input:100,cached:0,output:40,reasoning:21,total:140};
  stream('codexState','Generated code',true,workUsage,1,true);
  stream('chatState','Existing response',true,undefined,1);
  assert.equal(panel.childElementCount,2);
  now += 500;
  change(select,'graph');
  assert.equal(panel.querySelectorAll('svg[display="block"]').length,2);
  const [guide,work] = panel.querySelectorAll('.rate-row');
  assert.match(work.textContent,/WorkRunning a command…≈4 reply tokens/);
  assert.match(work.querySelector('.rate-counts')?.textContent ?? '',/Observed turn tokens 140Input 100 · Cached 0Output 40 · Reasoning 21/);
  assert.match(work.textContent,/Reply ≈7.0 tok\/sInput 100 tok\/s · Output 40 tok\/s/);
  assert.match(work.textContent,/1 tool action/);
  assert.match(guide.querySelector('.rate-tool-marks')?.getAttribute('d') ?? '',/^M/);
  assert.match(work.querySelector('.rate-tool-marks')?.getAttribute('d') ?? '',/^M/);
  now += 500;
  tick();
  assert.doesNotMatch(work.textContent,/tok\/s/);
  assert.match(work.querySelector('.rate-tool-band')?.getAttribute('d') ?? '',/^M/);
  assert.equal(guide.querySelector('.rate-reasoning-line')?.getAttribute('d'),'');
  for (const field of ['input','cached','output','reasoning','reply']) {
    assert.match(work.querySelector('.rate-' + field + '-line')?.getAttribute('d') ?? '',/^M/);
  }
  stream('codexState','Generated code and tests',true,{...workUsage,input:105,output:44,total:149},1,true);
  now += 500;
  tick();
  assert.match(work.textContent,/Input 5 tok\/s · Output 4 tok\/s/);
  assert.match(work.querySelector('.rate-input-line')?.getAttribute('d') ?? '',/V22\.1$/);
  assert.equal(work.querySelector('.rate-reply-point')?.getAttribute('display'),'block');
  stream('chatState','Finished',false,{input:800,output:22,reasoning:17,total:822},1);
  stream('codexState','Stopped',false,{...workUsage,input:115,cached:40,output:44,total:159},2,true);
  assert.equal(panel.childElementCount,2);
  assert.match(guide.textContent,/≈2 reply tokens/);
  assert.match(guide.querySelector('.rate-counts')?.textContent ?? '',/Turn tokens 822Input 800 · Cached —Output 22 · Reasoning 17/);
  assert.ok(guide.querySelector('.rate-reasoning-line')?.getAttribute('d'));
  assert.equal(guide.querySelector('.rate-reasoning-point')?.getAttribute('display'),'block');
  assert.match(work.querySelector('.rate-counts')?.textContent ?? '',/Observed turn tokens 159Input 115 · Cached 40/);
  assert.match(work.textContent,/2 tool actions/);
  assert.equal(work.querySelector('.rate-tool-marks')?.getAttribute('d')?.match(/M/g)?.length,2);
  now += 10000;
  tick();
  assert.ok(panel.hidden);
  assert.equal(panel.childElementCount,0);
  stream('chatState','New');
  change(select,'off');
  assert.ok(panel.hidden);
  assert.ok(!messages.some(m => m.type === 'usage' && m.action === 'retain'));
});

test('Work actions can be grouped, interleaved or hidden without changing the reply', async t => {
  const {element,receive,messages,change,sol} = await openSidebar(t);
  const setting = element('workActions');
  const before = 'I’ll run the tests.';
  const after = 'The tests failed.';
  const activity = {id:'check',kind:'command',status:'inProgress',lines:['npm test'],afterReply:1};
  const show = (action, status, ordered = true) => receive({type:'codexState',busy:status === 'inProgress',model:sol,
    entries:[{id:'work',draft:'Test',status,reply:before + '\n\n' + after,
      ...(ordered && {replyBreaks:[before.length,before.length + 2 + after.length]}),activities:[action]}]});
  show(activity,'inProgress');
  assert.equal(setting.value,'grouped');
  const grouped = element('turns').querySelector('details.turn-activity');
  assert.equal(grouped?.hasAttribute('hidden'),false);

  change(setting,'inline');
  assert.ok(messages.some(message => message.type === 'composerPreference' && message.key === 'workActions' && message.value === 'inline'));
  assert.equal(grouped?.hasAttribute('hidden'),true);
  const inline = element('turns').querySelector('.turn-inline');
  assert.ok(inline);
  assert.deepEqual([...inline.children].map(node => node.className),['turn-reply','turn-activity','turn-reply']);
  assert.match(inline.children[1].querySelector('summary')?.textContent ?? '',/in progress · npm test/);
  inline.children[1].setAttribute('open','');
  show({...activity,status:'failed'},'completed');
  assert.ok(inline.children[1].hasAttribute('open'));
  assert.match(inline.children[1].querySelector('summary')?.textContent ?? '',/1 failed/);
  assert.match(inline.children[2].textContent,/The tests failed/);

  change(setting,'hidden');
  assert.equal(inline.hasAttribute('hidden'),true);
  assert.equal(grouped?.hasAttribute('hidden'),true);
  assert.match(element('turns').querySelector('.turn-reply')?.textContent ?? '',/The tests failed/);
  change(setting,'inline');
  show(activity,'completed',false);
  assert.equal(inline.hasAttribute('hidden'),true);
  assert.equal(grouped?.hasAttribute('hidden'),false);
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
  const composer = element('composer');
  const workMode = /** @type {HTMLInputElement} */ (composer.querySelector('.toolbar [name="mode"][value="codex"]'));
  assert.equal(workMode.form,composer);
  function checkUsageButton(pressed) {
    assert.equal(document.querySelectorAll('#show-usage').length,1);
    assert.ok(usage.matches('.header-actions > button.icon-button'));
    assert.equal(usage.nextElementSibling,element('open-settings'));
    assert.equal(usage.title,'Usage');
    assert.equal(usage.getAttribute('aria-label'),'Usage');
    assert.equal(usage.getAttribute('aria-pressed'),String(pressed));
  }
  checkUsageButton(false);
  Object.defineProperties(conversation,{scrollHeight:{value:900},clientHeight:{value:300}});
  conversation.scrollTop = 130;
  edit('Compare these designs.');
  element('effort-check').click();
  const check = messages.at(-1);
  assert.equal(check.type,'assessmentRequest');
  const before = messages.length;
  usage.click();
  checkUsageButton(true);
  assert.equal(element('workspace').hidden,true);
  assert.equal(element('dashboard').hidden,false);
  composer.dispatchEvent(new window.Event('submit'));
  conversation.scrollTop = 0;
  receive({type:'assessmentResult',requestId:check.requestId,
    result:{advice:{effort:'high'},requestedModel:astra,responseModel:astra.id}});
  await Promise.resolve();
  usage.click();
  assert.equal(element('workspace').hidden,false);
  checkUsageButton(false);
  assert.equal(conversation.scrollTop,130);
  assert.equal(element('dashboard').hidden,true);
  assert.equal(element('draft').value,'Compare these designs.');
  assert.equal(element('effort').value,'low');
  assert.equal(element('effort-check').textContent,'Suggest High');
  assert.deepEqual(messages.slice(before),[{type:'usage',action:'sync'},{type:'usage',action:'close'}]);
  workMode.click();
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
  assert.match(element('live-rates').textContent,/Work.*≈[1-9].*tok\/s/);
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));
  assert.equal(document.activeElement,element('show-usage'));
  assert.equal(element('show-usage').nextElementSibling,element('open-settings'));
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

test('the conversation keeps its reading position across route changes and streaming', async t => {
  const {receive, astra} = await openSidebar(t);
  const pane = element('conversation');
  let height = 800;
  Object.defineProperties(pane,{scrollHeight:{get:()=>height},clientHeight:{value:300}});
  const guide = () => receive({type:'chatState',streamId:'shared',busy:true,entries:[{id:'guide',draft:'Read',status:'inProgress',reply:'Guide'}]});
  guide();
  receive({type:'codexState',streamId:'shared',model:astra,busy:true,entries:[{id:'work',draft:'Run',status:'inProgress',reply:'Work'}]});
  assert.equal(pane.scrollTop,height);
  pane.scrollTop = 110;
  pane.dispatchEvent(new window.Event('scroll'));
  assert.equal(element('follow-active').hidden,false);
  height += 100;
  guide();
  /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=codex]')).click();
  assert.equal(pane.scrollTop,110);
  element('follow-active').click();
  assert.equal(pane.scrollTop,height);
  assert.equal(element('follow-active').hidden,true);
  height += 100;
  guide();
  assert.equal(pane.scrollTop,height);
});

test('one transcript shows both live sessions in send order and retains turns when the route changes', async t => {
  const {receive, edit, astra, messages} = await openSidebar(t);
  const guide = reply => receive({type:'chatState',streamId:'shared',busy:true,entries:[
    {id:'guide',startedAt:2,draft:'Research',status:'inProgress',reply}]});
  const work = reply => receive({type:'codexState',streamId:'shared',model:astra,busy:true,entries:[
    {id:'work',startedAt:1,draft:'Implement',status:'inProgress',reply}]});
  guide('Checking docs');
  work('Running tests');
  const guideMode = /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=chat]'));
  const workMode = /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=codex]'));
  const guideLabel = /** @type {HTMLLabelElement} */ (guideMode.parentElement);
  const workLabel = /** @type {HTMLLabelElement} */ (workMode.parentElement);
  assert.equal(guideMode.getAttribute('aria-label'),'Guide — running');
  assert.equal(workMode.getAttribute('aria-label'),'Work — running');
  assert.ok(guideLabel.classList.contains('is-running'));
  assert.ok(workLabel.classList.contains('is-running'));
  assert.equal(guideMode.checked,true);
  assert.equal(workMode.checked,false);
  assert.equal(element('running').textContent,'Guide running · Work running');
  const turns = element('turns');
  assert.deepEqual([...turns.querySelectorAll('.turn-draft')].map(e => e.textContent), ['Implement','Research']);
  const first = turns.firstElementChild;
  edit('Keep this draft');
  /** @type {HTMLInputElement} */ (document.querySelector('[name=mode][value=codex]')).click();
  work('Tests passed');
  guide('Found docs');
  assert.equal(turns.firstElementChild,first);
  assert.match(turns.textContent,/Work[\s\S]*Tests passed/);
  assert.match(turns.textContent,/Guide[\s\S]*Found docs/);
  assert.equal(element('draft').value,'Keep this draft');
  assert.ok(!messages.some(m => ['chatSend','codexSend'].includes(m.type)));
  receive({type:'chatState',streamId:'shared',busy:false,entries:[]});
  assert.equal(guideMode.getAttribute('aria-label'),'Guide');
  assert.equal(workMode.getAttribute('aria-label'),'Work — running');
  assert.equal(workMode.checked,true);
  receive({type:'codexState',streamId:'shared',model:astra,busy:false,entries:[]});
  assert.equal(workMode.getAttribute('aria-label'),'Work');
  assert.ok(!guideLabel.classList.contains('is-running'));
  assert.ok(!workLabel.classList.contains('is-running'));
});

test('contextual help keeps the underlying dialog, draft and effort intact', async t => {
  const {messages,edit} = await openSidebar(t,{selection:'manual',chat:'high'});
  edit('Check the existing plan');
  const draft = element('draft');
  const effort = element('effort');
  const count = messages.length;
  for (const [id,heading] of /** @type {const} */ ([['settings','Access and checks'],['handover','Sharing context']])) {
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

test('Guide applies response length to one draft and rejects stale checks', async t => {
  const {element, messages, receive, edit, sol} = await openSidebar(t, {chatgptTrigger:'manual', responseLength:'balanced'});
  const chip = element('effort-check');
  const apply = element('apply-response-length');
  const submit = () => {
    element('composer').dispatchEvent(new window.Event('submit'));
    return messages.findLast(message => message.type === 'chatSend');
  };
  const acknowledge = (requestId, accepted) => receive({type:'submission', requestId, accepted});
  function check() {
    chip.click();
    return messages.findLast(message => message.type === 'assessmentRequest')?.requestId;
  }
  async function advise(requestId) {
    receive({type:'assessmentResult', requestId, result:{advice:{
      effort:'high', responseLength:'concise', purpose:'Explain the decision.',
      work:'Compare the evidence.', reason:'Verify the conclusion.',
    }}});
    await Promise.resolve();
    await Promise.resolve();
  }

  edit('Which option fits? Answer briefly.');
  const beforeEdit = check();
  edit('Which option fits the deadline? Answer briefly.');
  await advise(beforeEdit);
  assert.equal(chip.textContent, 'Check draft');

  receive({type:'codexState', model:sol, entries:[], loading:false});
  const beforeSwitch = check();
  /** @type {HTMLInputElement} */ (document.querySelector('input[value="codex"]')).click();
  await advise(beforeSwitch);
  assert.equal(chip.textContent, 'Check draft');
  /** @type {HTMLInputElement} */ (document.querySelector('input[value="chat"]')).click();

  const pending = check();
  const original = submit();
  assert.equal(original?.effort, 'medium');
  assert.equal(original?.responseLength, undefined);
  acknowledge(original?.requestId, false);
  await advise(pending);
  chip.click();
  assert.match(element('effort-summary').textContent ?? '', /Suggested response lengthConcise/);
  apply.focus();
  document.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  assert.equal(element('effort-details').hidden, true);
  assert.equal(document.activeElement, chip);
  chip.click();
  apply.click();
  assert.equal(element('response-length').value, 'balanced');
  assert.equal(element('effort').value, 'medium');
  assert.match(element('send').title, /Concise response/);
  assert.equal(messages.some(message => message.type === 'composerPreference' && message.key === 'responseLength'), false);

  const first = submit();
  assert.equal(first?.responseLength, 'concise');
  acknowledge(first?.requestId, false);
  const retry = submit();
  assert.equal(retry?.responseLength, 'concise');
  acknowledge(retry?.requestId, true);
  edit('Explain the trade-offs.');
  assert.equal(submit()?.responseLength, undefined);
});
