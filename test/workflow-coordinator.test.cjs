const {test} = require('node:test');
const assert = require('node:assert/strict');
const {WorkflowCoordinator} = require('../src/workflow/workflow.cjs');
const {WorkBudget} = require('../src/workflow/work-allocation.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(outcome = 'observed') {
  const calls = [];
  const record = {id:'task',chat:'guide',codex:'work',state:'completed',share:true,summary:'Tests passed'};
  const entry = {taskId:record.id,draft:'Implement storage'};
  const chat = {entries:[],access:{},connection:{chatModel:{id:'guide',efforts:['low']}}};
  const handover = {
    sessions:{chat,codex:{entries:[entry]}},
    stores:{chat:{activeId:'guide'},codex:{activeId:'work',flush:async () => { calls.push('flush'); }}},
    revision:() => 'revision',link:() => ({id:'pair'}),
  };
  const project = {name:'storage.md',hash:'initial'};
  const plans = {
    save(w) { calls.push('plan'); w.project = project; },
    check:() => ({activity:''}),
    recordWork() { calls.push('work'); },
    recordReview(w) {
      calls.push('evidence');
      assert.equal(w.plan.completed.length,1);
      w.project = {...project,hash:'reviewed'};
    },
  };
  const store = {
    load() { calls.push('load'); return {state:undefined,otherPlans:[]}; },
    async save(w) { calls.push('save ' + w.stage); },
  };
  const history = {find:() => record,save:async () => { calls.push('journal'); }};
  const reviewer = {
    settings:() => ({checker:'rules'}),
    async assess(w,work,summary) {
      assert.equal(work,entry);
      assert.equal(summary,record.summary);
      calls.push('assess');
      return {effort:'low'};
    },
    start(w,context,done) {
      calls.push('review');
      assert.equal(context.check.effort,'low');
      void done({id:w.review,status:'completed',decision:'complete',milestone:{met:true}});
      return true;
    },
  };
  const git = {
    async commitReviewed(request,current) {
      calls.push('commit');
      assert.equal(current(),true);
      assert.deepEqual(request,{title:'Store entries',task:'task',project:{...project,hash:'reviewed'}});
      return '12345678';
    },
  };
  const workflow = new WorkflowCoordinator({
    store,plans,handover,history,reviewer,publish:()=>{},warn:assert.fail,
    verify(work) { assert.equal(work,entry); calls.push('verify'); return {outcome}; },
  });
  const config = {version:workflow.version,goal:'Tracker',effort:'low',adaptive:true,
    plan:{pending:['Store entries'],notes:''},commitMilestones:true};
  const previous = workflow.validate(config,true);
  workflow.accepted(record,workflow.prepare(record.chat,record.codex,config,previous,git));
  return {workflow,record,store,calls,plans};
}

test('review orchestration delegates verification, assessment and commit after the corresponding saves', async () => {
  const {workflow,record,calls} = fixture();
  workflow.finished(record);
  await settle();
  assert.deepEqual(calls,[
    'load','plan','save working','work','save working','verify','save waiting',
    'save checking','flush','journal','assess','save reviewing','review','evidence',
    'save committing','commit','save complete',
  ]);
  assert.equal(workflow.state.lastCommit,'12345678');
  assert.equal(workflow.git,undefined);
  assert.equal(workflow.authorised,false);
});

test('failed verification prevents review and commit despite a positive display summary', async () => {
  const {workflow,record,calls} = fixture('failed');
  workflow.finished(record);
  await settle();
  assert.equal(workflow.state.stage,'paused');
  assert.equal(workflow.git,undefined);
  assert.deepEqual(calls.slice(calls.indexOf('verify')),['verify','save paused']);
});

test('an exhausted allocation budget saves Work evidence and grants no further request', async () => {
  const {workflow,record,calls} = fixture();
  workflow.workBudget = new WorkBudget({tokens:10,minutes:10,tools:10,maxEffort:'high'});
  workflow.work.metrics = {record:assert.fail,observation:(workflowId,kind,key,value) => {
    assert.deepEqual([workflowId,kind,key,value],[workflow.state.id,'codex','task',record.id]);
    return {id:'observed',total:10,toolCalls:1};
  }};
  workflow.finished(record);
  await settle();
  assert.equal(workflow.state.stage,'paused');
  assert.match(workflow.state.reason,/token budget/);
  assert.equal(workflow.authorised,false);
  assert.equal(workflow.workBudget,undefined);
  assert.ok(calls.includes('work'));
  assert.ok(!calls.includes('assess'));
  assert.ok(!calls.includes('commit'));
});

test('pause during the committing write prevents the Git operation', async () => {
  const {workflow,record,store,calls} = fixture();
  const save = store.save;
  store.save = async w => {
    await save(w);
    if (w.stage === 'committing') workflow.pause();
  };
  workflow.finished(record);
  await settle();
  assert.equal(workflow.state.stage,'paused');
  assert.ok(calls.includes('save committing'));
  assert.ok(!calls.includes('commit'));
  assert.equal(workflow.git,undefined);
});

test('a rejected plan write leaves the live checklist intact and prevents a commit', async () => {
  const {workflow,record,plans,calls} = fixture();
  plans.recordReview = () => { throw Error('Plan changed'); };
  const warnings = [];
  workflow.warn = message => warnings.push(message);
  workflow.finished(record);
  await settle();
  assert.equal(warnings.length,1);
  assert.equal(workflow.state.stage,'paused');
  assert.deepEqual(workflow.state.plan.pending,['Store entries']);
  assert.deepEqual(workflow.state.plan.completed,[]);
  assert.ok(!calls.includes('commit'));
});
