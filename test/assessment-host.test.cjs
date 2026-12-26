const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createAssessments} = require('../src/assessment/assessment-host.cjs');

test('mode checks keep local context bounded and discard advice after a history change', async () => {
  const messages = [];
  let revision = 1;
  let canUseWork = true;
  let historyCount = 0;
  /** @type {(result:{mode:string,reason:string}) => void} */
  let resolve = () => assert.fail('The local check did not start.');
  const checker = {provider:'ollama', suggest({history}) {
    historyCount = history.length;
    assert.ok(history.every(turn => turn.assistant.length <= 350));
    return new Promise(done => { resolve = done; });
  }};
  const complete = {status:'completed', draft:'Question', reply:'a'.repeat(1000)};
  const host = createAssessments({
    webview:{postMessage:message => messages.push(message)}, log:{info(){},warn:assert.fail},
    chat:{entries:Array(6).fill(complete)}, session:{entries:[]},
    handover:{revision:() => revision}, getModeChecker:() => checker, canUseWork:() => canUseWork,
    tasks:{}, codexStore:{}, assessment:{assess:assert.fail}, metrics:{}, getChecker:() => undefined,
  });
  const request = {requestId:1, checkId:'mode-check', mode:'chat', draft:'Reproduce the failure'};
  const result = {mode:'work', reason:'Reproduction needs repository work.'};
  const first = host.checkMode(request);
  resolve(result);
  await first;
  assert.equal(historyCount, 4);
  assert.deepEqual(messages.at(-1).suggestion, {mode:'codex', reason:result.reason});

  const stale = host.checkMode({...request, requestId:2});
  revision++;
  resolve(result);
  await stale;
  assert.equal(messages.at(-1).cancelled, true);

  canUseWork = false;
  const unavailable = host.checkMode({...request, requestId:3});
  resolve(result);
  await unavailable;
  assert.equal(messages.at(-1).suggestion, undefined);
});

test('composer and reviewed task checks cancel independently and discard late replies', async () => {
  const messages = [], checks = [], metrics = [];
  const host = createAssessments({
    webview:{postMessage:message => messages.push(message)},
    log:{info(){},warn:assert.fail}, metrics:{record:(_,row) => metrics.push(row)},
    chat:{entries:[]}, session:{entries:[]}, getChecker:() => undefined,
    tasks:{preview:{attachment:{id:'brief',destinationId:'target'}},valid:() => true},
    handover:{attachment:() => undefined}, codexStore:{records:new Map()},
    assessment:{assess:(_,signal) => new Promise(resolve => checks.push({signal,resolve}))},
  });
  const composer = host.assess({requestId:1,mode:'chat',draft:'Question'});
  const task = host.assess({requestId:2,checkId:'ac32821e-37c9-4b7b-8f24-bb06e7bca6a1',mode:'codex',draft:'Review',attachmentId:'brief'});
  assert.equal(checks[0].signal.aborted,false);
  host.cancelRequest({requestId:1});
  assert.equal(checks[0].signal.aborted,true);
  assert.equal(checks[1].signal.aborted,false);
  for (const check of checks) check.resolve({outcome:'no-suggestion'});
  await Promise.all([composer,task]);
  assert.deepEqual(messages.map(m => [m.requestId,!!m.cancelled]),[[1,true],[2,false]]);
  assert.deepEqual(metrics.map(row => row.checkId),['ac32821e-37c9-4b7b-8f24-bb06e7bca6a1']);
});

test('Work assessment validates exact pairs and cancels advice when a candidate is withdrawn', async () => {
  const base = {id:'base', name:'Base', defaultEffort:'medium', efforts:['medium']};
  const alternate = {id:'alternate', name:'Alternate', defaultEffort:'high', efforts:['high']};
  let candidates = [base, alternate];
  /** @type {(result: object) => void} */
  let resolve = () => assert.fail('Check did not start.');
  /** @type {{defaultEffort?:string,targetModel?:string,candidateModels?:object[]}} */
  let input = {};
  const messages = [];
  const host = createAssessments({
    webview:{postMessage:message => messages.push(message)},
    log:{info(){},warn:assert.fail}, metrics:{record(){}},
    chat:{}, session:{model:base, entries:[], draftModels:() => candidates},
    tasks:{valid:() => false}, handover:{attachment(){}}, codexStore:{}, getChecker:() => undefined,
    assessment:{assess(value) { input = value; return new Promise(done => { resolve = done; }); }},
  });
  const request = {requestId:1, mode:'codex', draft:'Diagnose an intermittent failure'};
  const advice = {modelId:alternate.id, effort:'high'};
  const check = host.assess(request);
  assert.equal(input.targetModel, base.id);
  assert.equal(input.defaultEffort, base.defaultEffort);
  assert.deepEqual(input.candidateModels, candidates);
  resolve({advice, outcome:'recommendation'});
  await check;
  assert.deepEqual(messages.at(-1).result.advice, advice);
  const unsupported = host.assess({...request, requestId:2});
  resolve({advice:{...advice, effort:'medium'}});
  await unsupported;
  assert.deepEqual(messages.at(-1).result,{advice:null,outcome:'unsupported-effort'});
  const withdrawn = host.assess({...request, requestId:3});
  candidates = [base];
  resolve({advice});
  await withdrawn;
  assert.equal(messages.at(-1).cancelled,true);
});
