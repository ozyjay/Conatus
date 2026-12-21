const {test} = require('node:test');
const assert = require('node:assert/strict');
const {allocateWork, validBudget, WorkBudget} = require('../src/workflow/work-allocation.cjs');

const model = {efforts:['low','medium','high']};
const observed = {outcome:'observed',checks:[{outcome:'observed'}],counts:{failures:0}};
const budget = {tokens:100,minutes:2,tools:4,maxEffort:'high'};

test('verified checkpoints escalate for material risk and de-escalate for a routine change', () => {
  assert.deepEqual(allocateWork('Fix the intermittent queue failure',model,'low',observed,'high'),
    {effort:'high',recommendation:'high',applied:true,allocationPolicy:1,allocationReason:'escalated'});
  assert.deepEqual(allocateWork('Document the queue in README',model,'high',observed,'high'),
    {effort:'low',recommendation:'low',applied:true,allocationPolicy:1,allocationReason:'de-escalated'});
});

test('reported passes and successful reruns keep prior effort on a routine milestone', () => {
  for (const evidence of [{...observed,outcome:'reported',checks:[]},{...observed,counts:{failures:1}}]) {
    assert.deepEqual(allocateWork('Document the queue in README',model,'high',evidence,'high'),
      {effort:'high',recommendation:'low',applied:false,allocationPolicy:1,allocationReason:'retained'});
  }
});

test('an approved High model is selected for risk and the base model returns at lower effort', () => {
  const base = {id:'base',efforts:['low','medium']};
  const high = {id:'high-model',efforts:['high']};
  const next = allocateWork('Diagnose the intermittent import failure',base,'medium',observed,'high',high);
  assert.deepEqual([next.modelId,next.baseModelId,next.effort],['high-model','base','high']);
  const routine = allocateWork('Document the import in README',base,'high',observed,'high',high);
  assert.deepEqual([routine.modelId,routine.baseModelId,routine.effort],['base','base','low']);
});

test('unknown or failed evidence, ambiguity and unsupported or unauthorised effort stop continuation', () => {
  for (const evidence of [undefined,{...observed,outcome:'unknown'},{...observed,outcome:'failed'},
    {...observed,otherFailure:true},{...observed,unconfirmed:1},{...observed,checks:[{outcome:'unknown'}]}]) {
    assert.throws(()=>allocateWork('Fix the intermittent queue failure',model,'low',evidence,'high'),/inconclusive/);
  }
  assert.throws(()=>allocateWork('Improve the queue',model,'low',observed,'high'),/effort decision/);
  assert.throws(()=>allocateWork('Fix the intermittent queue failure',model,'low',observed,'medium'),/approved or supported/);
  assert.throws(()=>allocateWork('Fix the intermittent queue failure',{efforts:['low']},'low',observed,'high'),/approved or supported/);
});

test('only complete observed totals count towards live allocation limits', () => {
  assert.equal(validBudget(budget),true);
  assert.equal(validBudget({...budget,minutes:0}),false);
  assert.equal(validBudget({...budget,tokens:'100'}),false);
  assert.equal(validBudget({...budget,maxEffort:'xhigh'}),false);
  const meter = new WorkBudget(budget);
  assert.equal(meter.observe({id:'work',total:70,toolCalls:2}),undefined);
  assert.equal(meter.observe({id:'work',total:70,toolCalls:2}),undefined);
  assert.match(meter.observe({id:'check',input:30,toolCalls:0}) ?? '',/unavailable/);
  assert.match(meter.observe({id:'review',total:30,toolCalls:1}) ?? '',/token budget/);
  assert.match(new WorkBudget(budget).observe({id:'work',total:40,toolCalls:4}) ?? '',/tool-call budget/);
  assert.match(new WorkBudget(budget,0).exhausted(120000) ?? '',/time budget/);
});
