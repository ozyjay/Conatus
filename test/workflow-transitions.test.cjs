const {test} = require('node:test');
const assert = require('node:assert/strict');
const transitions = require('../src/workflow/workflow-transitions.cjs');

const working = Object.freeze({id:'plan',task:'task',codex:'work',stage:'working'});
const paused = Object.freeze({...working,stage:'paused'});
const waiting = Object.freeze({...working,stage:'waiting',link:'pair'});
const reviewing = Object.freeze({...waiting,stage:'reviewing',review:'review'});
const completed = Object.freeze({id:'task',state:'completed',share:true,summary:'Done'});

test('restart pauses unfinished work without reactivating a completed workflow', () => {
  for (const stage of ['working','waiting','checking','reviewing','approval','paused']) {
    assert.equal(transitions.restore({stage})?.stage,'paused');
  }
  assert.equal(transitions.restore({stage:'complete'}),undefined);
  assert.equal(transitions.restore(undefined),undefined);
});

test('commands reject stale workflows, unknown actions and resume without fresh settings', () => {
  const resume = {id:'plan',action:'resume',config:{}};
  assert.equal(transitions.command(paused,resume),'resume');
  for (const w of [undefined,working,reviewing,{...paused,stage:'complete'}])
    assert.equal(transitions.command(w,resume),undefined);
  for (const message of [{...resume,id:'old'},{...resume,config:null},{...resume,action:'advance'}])
    assert.equal(transitions.command(paused,message),undefined);
  for (const action of ['pause','end'])
    assert.equal(transitions.command(working,{id:'plan',action}),action);
});

test('pause stops only the matching Guide review and preserves terminal progress', () => {
  assert.deepEqual(transitions.pause(reviewing,'task','Interrupted'),{
    stopReview:true,transition:{stage:'paused',reason:'Interrupted'},
  });
  assert.equal(transitions.pause(reviewing,'other').stopReview,false);
  assert.equal(transitions.pause(working,'task').stopReview,false);
  assert.equal(transitions.pause({...working,stage:'complete'},'task').transition,undefined);
});

test('live authority requires unchanged settings, conversation pair and review revision', () => {
  const current = {authorised:true,settingsChanged:false,matches:true,linkId:'pair',revisionChanged:false,workActive:false};
  assert.equal(transitions.interruption(reviewing,current),undefined);
  for (const change of [{settingsChanged:true},{matches:false},{linkId:'other'},{revisionChanged:true},{workActive:true}]) {
    assert.equal(transitions.interruption(reviewing,{...current,...change})?.stage,'paused');
    assert.equal(transitions.interruption(paused,{...current,...change,authorised:false}),undefined);
  }
  assert.equal(transitions.interruption(working,{...current,workActive:true,revisionChanged:true}),undefined);
  assert.equal(transitions.interruption({...reviewing,stage:'checking'},{...current,workActive:true})?.stage,'paused');
});

test('only a matching live completion can enter waiting', () => {
  const live = {authorised:true,recovered:false,linkId:'pair'};
  assert.deepEqual(transitions.afterWork(working,completed,live),{stage:'waiting',link:'pair'});
  for (const change of [{recovered:true},{authorised:false}])
    assert.equal(transitions.afterWork(working,completed,{...live,...change}),undefined);
  for (const state of [paused,waiting,reviewing,{...working,task:'other'}])
    assert.equal(transitions.afterWork(state,completed,live),undefined);
  for (const change of [{state:'failed'},{state:'interrupted'},{share:false},{summary:''}])
    assert.equal(transitions.afterWork(working,{...completed,...change},live)?.stage,'paused');
  assert.equal(transitions.afterWork(working,completed,{...live,linkId:undefined})?.stage,'paused');
});

test('waiting requires live consent, idle sessions and no outstanding handover', () => {
  const idle = {authorised:true,workActive:false,chatActive:false,pending:false,preview:false};
  assert.equal(transitions.readyForReview(waiting,idle),true);
  for (const change of [{authorised:false},{workActive:true},{chatActive:true},{pending:true},{preview:true}])
    assert.equal(transitions.readyForReview(waiting,{...idle,...change}),false);
  for (const state of [undefined,paused,working,reviewing])
    assert.equal(transitions.readyForReview(state,idle),false);
});

test('resume distinguishes active Work, recoverable results and previously reviewed tasks', () => {
  const facts = {activeTask:undefined,reviewed:undefined};
  assert.equal(transitions.resume(working,completed,facts),undefined);
  assert.equal(transitions.resume(paused,{...completed,state:'running'},{...facts,activeTask:'task'})?.stage,'working');
  assert.equal(transitions.resume(paused,completed,facts)?.stage,'waiting');
  assert.equal(transitions.canResume(paused,completed,true,'work'),true);
  assert.equal(transitions.canResume(paused,completed,false,'work'),false);
  assert.equal(transitions.canResume(paused,completed,true,'other'),false);
  assert.equal(transitions.canResume(paused,{...completed,state:'running'},true,undefined),true);
  for (const record of [undefined,{...completed,id:'old'}])
    assert.equal(transitions.canResume(paused,record,true,'work'),false);
  const reviewed = {...facts,reviewed:{decision:'propose'}};
  assert.equal(transitions.resume(paused,completed,reviewed)?.stage,'approval');
});

test('review needs a shared Work result and cannot replay a completed review', () => {
  const facts = {hasEntry:true,reviewed:false};
  assert.equal(transitions.startReview(waiting,completed,facts)?.stage,'checking');
  assert.equal(transitions.startReview(waiting,completed,{...facts,reviewed:true})?.stage,'paused');
  assert.equal(transitions.startReview(waiting,completed,{...facts,hasEntry:false})?.stage,'paused');
  assert.equal(transitions.startReview(waiting,{...completed,share:false},facts)?.stage,'paused');
  assert.equal(transitions.startReview(paused,completed,facts),undefined);
});

test('late checks cannot restart a paused or unauthorised review', () => {
  const checking = {...waiting,stage:'checking'};
  assert.equal(transitions.afterCheck(checking,true,undefined)?.stage,'reviewing');
  assert.deepEqual(transitions.afterCheck(checking,true,'Clarify?'),{stage:'paused',reason:'Clarify?'});
  assert.equal(transitions.afterCheck(checking,false,undefined),undefined);
  assert.equal(transitions.afterCheck(paused,true,undefined),undefined);
});

test('only a matching Guide review can propose a task, pause or complete the goal', () => {
  const reply = {id:'review',status:'completed',decision:'propose'};
  assert.deepEqual(transitions.afterReview(reviewing,reply),{stage:'approval'});
  assert.deepEqual(transitions.afterReview(reviewing,{...reply,decision:'correct'}),{stage:'approval'});
  assert.deepEqual(transitions.afterReview(reviewing,{...reply,decision:'complete'}),{stage:'complete',reason:'Goal met'});
  assert.equal(transitions.afterReview(reviewing,{...reply,decision:'blocked'})?.stage,'paused');
  assert.equal(transitions.afterReview(reviewing,{...reply,status:'failed'})?.stage,'paused');
  assert.equal(transitions.afterReview(reviewing,{...reply,id:'old'}),undefined);
  assert.equal(transitions.afterReview(paused,reply),undefined);
});
