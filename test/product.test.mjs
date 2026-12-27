import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Metrics, difference, responseUsage} from '../src/usage/metrics.cjs';
import {verificationEvidence} from '../src/usage/task-result.cjs';
import {totals, periodRows} from '../media/usage/usage.mjs';
import {explain, assessDraft, assessReview} from '../media/assessment/assessment.mjs';
import {compare, fixtures} from '../src/assessment/benchmark.cjs';
import {validEvent} from '../src/codex/codex-client.cjs';

const model = {id:'demo',efforts:['low','medium','high'],defaultEffort:'medium'};
test('all ten benchmark categories compare three runs with independent fixed baselines', async () => {
  assert.equal(fixtures.length,30);
  assert.equal(new Set(fixtures.map(f => f.id.split('-')[0])).size,10);
  const rows = await compare(model,{rules:input => assessDraft({...input,model})});
  assert.equal(rows.length,210);
  assert.equal(rows.filter(r => r.provider === 'rules').length,90);
  for (const id of ['implementation-1','investigation-1','ambiguous-1','followup-1'])
    assert.ok(rows.find(r => r.provider === 'rules' && r.id === id)?.agreement);
});

test('interaction does not determine effort and linked corrections stay advisory', () => {
  const draft = 'Rename the Retry button to Try again in the failed-job dialog.';
  const original = assessDraft({draft,mode:'chat',model,automatic:true});
  const hint = explain(original,{draft,model,correction:true});
  assert.equal(original?.effort,'low');
  assert.ok(hint?.effort && hint.factors);
  assert.equal(hint.interaction,'execute');
  assert.equal(hint.effort,'medium');
  assert.match(hint.factors.at(-1) ?? '',/unsuccessful/);
  const ambiguous = {question:'Which goal?'};
  assert.equal(explain(ambiguous,{model,draft,correction:true}),ambiguous);
});

test('usage stays in memory unless enabled, omits text, expires and deletes', async () => {
  /** @type {{rows:{end:number}[]} | undefined} */
  let disk;
  const storage = {get:()=>disk,update:async (k,v)=>{disk=v;}};
  const metrics = new Metrics(storage,()=>{},assert.fail);
  const start = Date.now()-100;
  metrics.record('chat',{start, turn:'a',...{draft:'secret',reply:'secret'},usage:[
    responseUsage({input_tokens:4,output_tokens:2,total_tokens:6}),responseUsage({input_tokens:5,output_tokens:3,total_tokens:8})]});
  metrics.record('codex',{start,origin:'a',task:'t',turn:'b',...{error:'secret'},usage:[undefined]});
  metrics.record('chat',{start,turn:'c',correction:'t'});
  assert.equal(new Set(metrics.rows.map(r=>r.workflow)).size,1);
  assert.equal(metrics.rows[0].total,14);
  assert.equal(storage.get(),undefined);
  metrics.handle({action:'retain',enabled:true});
  await metrics.tail;
  assert.doesNotMatch(JSON.stringify(storage.get()),/secret/);
  const persisted = storage.get();
  assert.ok(persisted);
  persisted.rows[0].end = 0;
  const restored = new Metrics(storage,()=>{},assert.fail);
  assert.equal(restored.rows.length,2);
  await restored.clear();
  assert.deepEqual(storage.get()?.rows,[]);
  restored.handle({action:'retain',enabled:false});
  await restored.tail;
  assert.equal(storage.get(),undefined);
});

test('an interrupted Guide turn keeps reported rounds without claiming a turn total', () => {
  const metrics = new Metrics({get:()=>undefined},()=>{},assert.fail);
  const report = {input:80,cached:0,output:20,reasoning:14,total:100};
  metrics.record('chat',{status:'interrupted',usage:[report]});
  const [row] = metrics.rows;
  assert.equal(row.total,undefined);
  assert.deepEqual(row.responses,[report]);
});

test('overlapping work counts once and totals distinguish partial and missing coverage', () => {
  assert.deepEqual(totals([{start:10,end:120,total:14},{start:30,end:140}]),{elapsed:130,tokens:14,partial:true});
  assert.equal(totals([{start:10,end:100}]).tokens,undefined);
  const counts = n => ({inputTokens:n,cachedInputTokens:0,outputTokens:n,reasoningOutputTokens:0,totalTokens:n*2});
  assert.equal(difference(counts(2),counts(4))?.total,4);
  assert.equal(difference(undefined,counts(2)),undefined);
  assert.equal(difference(counts(4),counts(2)),undefined);
  assert.ok(validEvent('thread/tokenUsage/updated',{turnId:'turn',threadId:'thread',tokenUsage:{total:counts(2)}}));
  assert.equal(validEvent('thread/tokenUsage/updated',{turnId:'turn'}),false);
});

test('an observed thread counts cumulative updates once and ignores stale turns', async () => {
  const {CodexSession} = await import('../src/codex/codex-session.cjs');
  const published = [];
  const session = new CodexSession({canUseWorkspace:()=>true,onChange(){
    published.push(session.snapshot().tokenUsage);
  }});
  const metrics = new Metrics({get:()=>undefined},()=>{},assert.fail);
  session.metrics = metrics;
  session.model = model;
  let n = 0;
  session.server = {async request(method) {
    if (method === 'thread/start' || method === 'thread/resume') return {thread:{id:'thread'}};
    if (method === 'thread/name/set') return {};
    return {turn:{id:String(++n),status:'inProgress'}};
  }};
  const notify = (turnId,tokens,extraInput=0) => session.notify('thread/tokenUsage/updated',{threadId:'thread',turnId,
    tokenUsage:{total:{inputTokens:tokens+extraInput,outputTokens:tokens,totalTokens:tokens*2+extraInput,
      cachedInputTokens:tokens/5,reasoningOutputTokens:tokens/2}}});
  const firstReading = {input:10,cached:2,output:10,reasoning:5,total:20};
  for (const turnId of ['1','2']) {
    assert.equal(session.send('Test','medium'),true);
    await new Promise(setImmediate);
    assert.equal(session.snapshot().tokenUsage,undefined);
    const beforeUsage = published.length;
    const extra = (Number(turnId)-1)*2;
    notify(turnId,Number(turnId)*10,extra);
    notify(turnId,Number(turnId)*10,extra);
    notify(turnId,Number(turnId)*10,extra+2);
    notify('unrelated',500);
    assert.deepEqual(published.slice(beforeUsage),[firstReading,{...firstReading,input:12,total:22}]);
    session.notify('turn/completed',{threadId:'thread',turn:{id:turnId,status:'completed',items:[]}});
  }
  assert.deepEqual(metrics.rows.map(r=>r.total),[22,22]);
  assert.deepEqual(session.snapshot().tokenUsage,{...firstReading,input:12,total:22});
  session.newConversation();
  assert.equal(session.snapshot().tokenUsage,undefined);
  session.restoreConversation({threadId:'thread',entries:[]});
  assert.equal(session.send('Test restored thread','medium'),true);
  await new Promise(setImmediate);
  notify('3',30);
  assert.equal(session.snapshot().tokenUsage,undefined);
  assert.deepEqual(session.snapshot().threadTokenUsage,{input:30,cached:6,output:30,reasoning:15,total:60});
  session.notify('turn/completed',{threadId:'thread',turn:{id:'3',status:'completed',items:[]}});
  assert.equal(session.snapshot().threadTokenUsage?.total,60);
  assert.equal(metrics.rows.at(-1)?.total,undefined);
});

test('storage failures leave measurement and conversation processing available', async () => {
  let warnings = 0;
  const metrics = new Metrics({get:()=>undefined,update:async()=>{throw Error('Disk unavailable');}},()=>{},()=>warnings++);
  metrics.handle({action:'retain',enabled:true});
  metrics.record('check',{provider:'rules',checkId:4,recommendation:'high'});
  metrics.record('chat',{checkId:4,effort:'high',recommendation:'high',applied:true});
  await metrics.tail;
  assert.ok(warnings > 0);
  assert.equal(metrics.rows.at(-1).assessment.provider,'rules');
  assert.equal(metrics.rows.at(-1).applied,true);
});

test('workflow reporting includes review overhead once and keeps task acceptance separate', () => {
  const metrics = new Metrics({get:()=>undefined,update:async()=>{}},()=>{},assert.fail);
  metrics.record('check',{checkId:3,usage:[{total:12}]});
  metrics.record('codex',{workflow:'w',task:'task',checkId:3,usage:[{total:90}]});
  metrics.record('check',{workflow:'w',automatic:true,checkId:4,status:'fallback',usage:[{total:6}]});
  metrics.record('chat',{workflow:'w',automatic:true,checkId:4,fallback:true,usage:[{total:40}]});
  const group = metrics.rows.filter(r => r.workflow === 'w');
  assert.equal(totals(group).tokens,148);
  assert.equal(group.filter(r => r.fallback).length,1);
  assert.equal(group.filter(r => r.automatic).length,2);
});

test('automatic review effort follows the evidence, uncertainty and objective', () => {
  const verification = verificationEvidence({status:'completed',reply:'Tests passed'});
  const check = (goal, instructions) => assessReview({goal,instructions,model,verification});
  assert.equal(check('Correct the settings label','Rename the Retry button to Try again')?.effort,'low');
  assert.equal(check('Find duplicate jobs','Investigate intermittent queue failures')?.effort,'high');
  assert.ok(check('Improve it','Update the settings')?.question);
});

import {OutputRate} from '../media/usage/live-rates.mjs';

test('live speed measures new text only and expires the one- and ten-second windows independently', () => {
  const rate = new OutputRate(0,120);
  rate.observe(250,160);
  rate.observe(500,160);
  assert.deepEqual(rate.sample(1000),{time:1000,current:10,average:10});
  rate.observe(1750,240);
  assert.deepEqual(rate.sample(2000),{time:2000,current:20,average:15});
  rate.observe(2250,230);
  assert.deepEqual(rate.sample(10000),{time:10000,current:0,average:3});
  assert.equal(rate.sample(10250).average,2);
  assert.equal(rate.sample(11750).average,0);
  assert.equal(rate.changes.length,0);
});

test('usage periods follow local completion dates and only include opted-in history', () => {
  const time = (offset, hour) => new Date(2026, 0, 3 + offset, hour).getTime();
  const rows = [0,-1,-6,-7,-29,-30].map(offset => ({
    end:time(offset,0), session:offset === -1 ? 'current' : 'old',
  }));
  const state = {session:'current', persist:true, rows};
  const now = time(0,12);
  assert.deepEqual(periodRows(state,'session',now),[rows[1]]);
  assert.deepEqual(periodRows(state,'1',now),rows.slice(0,1));
  assert.deepEqual(periodRows(state,'7',now),rows.slice(0,3));
  assert.deepEqual(periodRows(state,'30',now),rows.slice(0,5));
  assert.deepEqual(periodRows({...state,persist:false},'30',now),[rows[1]]);
});
