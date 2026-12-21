const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {execFileSync} = require('node:child_process');
const {planBenchmark} = require('../src/usage/plan-benchmark.cjs');
const {compare,comparePlans,rollout,reconcile} = require('../scripts/goal-benchmark.cjs');

const revision = 'a'.repeat(40);
const doc = {goal:'Build tracker',plan:{pending:[],completed:[{title:'Persist entries'}],notes:'Offline'},
  activity:'### Work · 2026-12-18T00:00:03.000Z\nprivate evidence\n### Guide · complete · 2026-12-18T00:00:07.000Z'};
const base = Date.parse('2026-12-18T00:00:00Z');
const row = {workflow:'id',model:'model',input:100,cached:80,output:10,total:110,private:'secret'};
const rows = [
  {...row,kind:'codex',task:'task',revision,start:base,end:base+3000},
  {...row,kind:'check',automatic:true,provider:'rules',start:base+3100,end:base+3200},
  {...row,kind:'chat',automatic:true,start:base+4000,end:base+7000},
  {...row,kind:'codex',workflow:'unrelated',start:base,end:base+2000},
];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'conatus-benchmark-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {brief,report} = planBenchmark(doc,rows);
  const file = path.join(dir,'rollout.jsonl');
  const goal = {objective:brief,createdAt:base/1000};
  const events = [];
  const add = (ms,payload,type='event_msg') => events.push({timestamp:new Date(base+ms).toISOString(),type,payload});
  add(0,{git:{commit_hash:revision},cwd:'private path'},'session_meta');
  add(0,{type:'thread_goal_updated',goal:{...goal,status:'active'}});
  for (const i of [0,1]) {
    add(3000*i,{type:'task_started'});
    add(3000*i,{model:'model',effort:'medium'},'turn_context');
    const usage = {input_tokens:100*(i+1),cached_input_tokens:80*(i+1),output_tokens:10*(i+1),total_tokens:110*(i+1)};
    for (const n of [1,2]) add(3000*i+n,{type:'token_count',info:{total_token_usage:usage}});
    add(3000*(i+1),{type:'task_complete',last_agent_message:'secret'});
  }
  add(6000,{type:'thread_goal_updated',goal:{...goal,status:'complete'}});
  const write = records=>fs.writeFileSync(file,records.map(e=>JSON.stringify(e)).join('\n'));
  write(events);
  return {dir,report,file,events,write};
}

test('portable benchmark compares equivalent work, counts cumulative usage once and excludes private content',t=>{
  const {dir,report,file} = fixture(t);
  const run = (...args)=>execFileSync(process.execPath,['scripts/goal-benchmark.cjs',...args],{encoding:'utf8'});
  const raw = run('goal',file);
  assert.doesNotMatch(raw+JSON.stringify(report),/secret|private|Persist entries|Build tracker|Offline/);
  const goal = path.join(dir,'goal.json'), plan = path.join(dir,'plan.json');
  fs.writeFileSync(goal,raw);
  fs.writeFileSync(plan,JSON.stringify(report));
  const result = JSON.parse(run('compare',plan,goal));
  assert.equal(result.standalone.total,220);
  assert.equal(result.standalone.uncachedInput,40);
  assert.equal(result.conatusMinusStandalone.total,0);
  assert.equal(result.conatusMinusStandalone.elapsedMs,1000);
  assert.equal(result.conatusMinusStandalone.activeMs,0);
  assert.equal(result.guide.total,110);
  assert.equal(result.localChecks,1);
});

test('paired plan comparison preserves Work decisions and rejects unmatched Guide effort',t=>{
  const {dir,report} = fixture(t);
  const [work,guide] = report.turns;
  const fixed = {...report,milestones:2,turns:[
    {...work,step:1,effort:'medium'},{...guide,step:1,effort:'medium'},
    {...work,step:2,start:work.start+8000,end:work.end+8000,effort:'medium'},
    {...guide,step:2,start:guide.start+8000,end:guide.end+8000,effort:'medium'},
  ]};
  const adaptive = structuredClone(fixed);
  Object.assign(adaptive.turns[2],{effort:'low',recommendation:'low',applied:true,output:5,total:105});
  const files = [path.join(dir,'fixed.json'),path.join(dir,'adaptive.json')];
  fs.writeFileSync(files[0],JSON.stringify(fixed));
  fs.writeFileSync(files[1],JSON.stringify(adaptive));
  const result = JSON.parse(execFileSync(process.execPath,
    ['scripts/goal-benchmark.cjs','compare-plans',...files],{encoding:'utf8'}));
  assert.deepEqual(result.adaptive.decisions[1],{step:2,effort:'low',recommendation:'low',applied:true});
  assert.equal(result.adaptiveMinusFixed.total,-5);
  assert.equal(result.adaptive.guide.total,result.fixed.guide.total);
  assert.throws(()=>comparePlans(fixed,fixed),/record adaptive Work recommendations/);
  const switching = structuredClone(adaptive);
  Object.assign(switching.turns[2],{model:'alternate',effort:'high',recommendation:'high'});
  assert.throws(()=>comparePlans(fixed,switching),/same Work model/);
  assert.deepEqual(comparePlans(fixed,switching,true).adaptive.decisions.map(({model,effort})=>[model,effort]),
    [['model','medium'],['alternate','high']]);
  adaptive.turns[3].effort = 'low';
  assert.throws(()=>comparePlans(fixed,adaptive),/same Guide model and fixed effort/);
});

test('a plan can span distinct Work rollouts with independent counters and milestone commits',t=>{
  const {dir,report,file,events,write} = fixture(t);
  const second = path.join(dir,'fresh.jsonl');
  const plan = path.join(dir,'plan.json');
  const first = events.slice(0,7);
  write(first);
  const later = first.map(e=>({...e,timestamp:new Date(Date.parse(e.timestamp)+8000).toISOString()}));
  later[0].payload = {git:{commit_hash:'b'.repeat(40)}};
  fs.writeFileSync(second,later.map(e=>JSON.stringify(e)).join('\n'));
  report.turns.push({...report.turns[0],start:base+8000,end:base+11000});
  fs.writeFileSync(plan,JSON.stringify(report));
  const run = (...files)=>execFileSync(process.execPath,['scripts/goal-benchmark.cjs','work',plan,...files],
    {encoding:'utf8',stdio:'pipe'});
  const result = JSON.parse(run(file,second));
  assert.equal(result.revision,revision);
  assert.deepEqual(result.turns.map(r=>r.total),[110,110,110]);
  assert.throws(()=>run(second,file),/chronological/);
  assert.throws(()=>run(file,file),/chronological/);
});

test('comparison rejects unmatched work, incomplete coverage and unfinished goals',async t=>{
  const {report,file,events,write} = fixture(t);
  const goal = await rollout(file);
  for (const change of [{revision:'b'.repeat(40)},{objectiveHash:'c'.repeat(64)}])
    assert.throws(()=>compare(report,{...goal,...change}),/differ/);
  assert.throws(()=>compare(report,{...goal,turns:goal.turns.map(r=>({...r,model:'other'}))}),/same Work model/);
  assert.throws(()=>planBenchmark(doc,rows.slice(1)),/ambiguous/);
  assert.throws(()=>planBenchmark(doc,[...rows,rows[0]]),/ambiguous/);
  delete report.turns[0].total;
  assert.throws(()=>compare(report,goal),/Incomplete/);
  assert.throws(()=>reconcile(report,goal),/dedicated/);
  const work = {revision,turns:goal.turns.slice(0,1)};
  assert.equal(compare(reconcile(report,work),goal).work.total,110);
  write(events.slice(0,-1));
  await assert.rejects(rollout(file),/completed standalone/);
  write(events.slice(0,-2));
  await assert.rejects(rollout(file),/finish/);
});

test('response records recover compaction, isolate approval mirrors and reject mismatched totals',async t=>{
  const {events,file,write} = fixture(t);
  const insert = events.findIndex(e=>e.payload.type==='task_complete');
  events[2].payload.turn_id='t';
  const response = (id,n,model='model')=>({timestamp:events[3].timestamp,type:'token_usage_record',
    payload:{response_id:id,turn_id:'t',root_turn_id:'t',model,usage:{
      input_tokens:n,cached_input_tokens:0,output_tokens:1,total_tokens:n+1}}});
  const first = response('a',100);
  Object.assign(first.payload.usage,{cached_input_tokens:80,output_tokens:10,total_tokens:110});
  const guardian = response('b',8,'codex-auto-review');
  const extra = response('c',4);
  events.splice(insert,0,first,guardian,guardian,extra,{type:'compacted',payload:{}});
  write(events);
  const result = await rollout(file);
  assert.deepEqual(result.turns.map(r=>[r.kind,r.total]),[['codex',115],['guardian',9],['codex',110]]);
  assert.equal(result.turns[0].responses,2);
  assert.ok('counters' in result.turns[0]);
  assert.equal(result.turns[0].counters?.total,110);
  write(events.filter(e=>e.type!=='compacted'));
  await assert.rejects(rollout(file),/reconcile/);
  events.splice(insert,0,response('a',17));
  write(events);
  await assert.rejects(rollout(file),/Conflicting/);
});
