const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {ChatSession} = require('../src/conversations/chat-session.cjs');
const {GuideReview} = require('../src/workflow/guide-review.cjs');
const {reviewScope} = require('../src/workflow/workflow-effort.cjs');
const {verificationEvidence,summary} = require('../src/usage/task-result.cjs');
const {Metrics} = require('../src/usage/metrics.cjs');

const file = {kind:'files',status:'completed',operations:['Updated'],lines:['README.md']};
const command = {kind:'command',status:'completed',lines:['git diff --check'],exitCode:0};
const entry = {draft:'Update the README test command',status:'completed',reply:'',activities:[file,command]};
const plan = {completed:[],pending:[entry.draft,'Verify deployment'],notes:'Keep the npm example'};
const w = {id:'workflow',goal:'Document the project',review:'review',task:'work',plan};
const quote = 'Run npm test to run all tests.';
const check = {effort:'low'};
const success = JSON.stringify({met:true,quote,reason:'The test command is documented.',instructions:'Replace task'});

test('only bounded changes with observed evidence receive focused verification',()=>{
  const scope = (task,workflow=w)=>reviewScope(workflow,task,verificationEvidence(task),undefined);
  assert.deepEqual(scope(entry),{file:'README.md',local:true});
  assert.equal(scope({...entry,draft:'Check permissions and intermittent failures'}),undefined);
  assert.equal(scope({...entry,activities:[file],reply:'Tests passed'}),undefined);
  assert.equal(scope({...entry,activities:[file,command,file]}),undefined);
  assert.equal(scope({...entry,activities:[file,{...command,exitCode:1}]}),undefined);
  assert.equal(scope(entry,{...w,plan:{...plan,pending:['Update README']}}),undefined);
  assert.equal(reviewScope(w,entry,verificationEvidence(entry),{summaries:[]}),undefined);
  assert.equal(reviewScope({...w,plan:{...plan,last:{}}},entry,verificationEvidence(entry),null),undefined);
});

function fixture(t,verify) {
  const root = fs.mkdtempSync(path.join(tmpdir(),'conatus-review-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'README.md'),quote);
  const requests = [];
  const chat = new ChatSession({chatModel:{id:'guide',efforts:['low']},async reply(model,history){
    requests.push(history);
    return JSON.stringify({decision:'blocked',milestoneMet:false,review:'Check evidence',instructions:'',
      evidence:'Insufficient evidence',documentation:'Review documentation'});
  }},()=>{});
  chat.workspace=()=>root;
  chat.setAccess({web:false,files:true,root});
  const metrics = new Metrics({get(){},async update(){}},()=>{},assert.fail);
  chat.metrics=metrics;
  const reviewer = new GuideReview(chat,()=>({provider:'apple',model:'Apple',verify}),verificationEvidence);
  function run(localReview=true,task=entry,workflow=w) {
    return new Promise(resolve=>assert.ok(reviewer.start(workflow,{entry:task,check,summary:summary(task),
      recovery:undefined,activity:'Manual note',localReview},resolve)));
  }
  return {requests,chat,metrics,run,root};
}

test('local verification reads the authorised document and can propose only the approved next step',async t=>{
  const f=fixture(t,async (prompt,text)=>{
    assert.equal(JSON.parse(text).text,quote);
    return success;
  });
  const review=await f.run();
  assert.equal(review.modelId,'Apple');
  assert.equal(review.localReview,true);
  assert.equal(review.instructions,plan.pending[1]);
  assert.match(review.milestone.evidence,/README.md/);
  assert.equal(f.requests.length,0);
  assert.equal(f.metrics.rows[0].localReview,true);
  assert.equal(f.metrics.rows[0].model,'Apple');
});

test('a fabricated citation, malformed output or missing consent falls back to Guide',async t=>{
  for (const raw of [success.replace(quote,'invented claim over twelve characters'),'invalid','{"met":false}']) {
    const f=fixture(t,async ()=>raw);
    const review=await f.run();
    assert.equal(review.decision,'blocked');
    assert.equal(review.modelId,'guide');
    assert.equal(review.localReview,undefined);
    assert.equal(f.requests.length,1);
  }
  const f=fixture(t,assert.fail);
  assert.equal((await f.run(false)).decision,'blocked');
});

test('cancelling local verification prevents fallback and progress',async t=>{
  const f=fixture(t,async ()=>{f.chat.stop(); return success;});
  const review=await f.run();
  assert.equal(review.status,'interrupted');
  assert.equal(f.requests.length,0);
});

test('compact Guide reviews preserve correction evidence without replaying historical requests',async t=>{
  const f=fixture(t,assert.fail);
  const prior = Array.from({length:15},()=>({status:'completed',draft:'old goal',reply:'old review '.repeat(150)}));
  f.chat.entries.push(...prior);
  const before = JSON.stringify(prior).length;
  for (const issue of ['stale active history','unrelated edits','executable bit','read-only sync']) {
    const task={...entry,draft:'Correct '+issue};
    const review=await f.run(false,task,{...w,plan:{...plan,last:{title:issue}}});
    assert.equal(review.decision,'blocked');
    const history=f.requests.at(-1);
    assert.equal(history.length,1);
    const prompt=history[0].content;
    assert.ok(prompt.includes(issue));
    assert.match(prompt,/Full review/);
    assert.match(prompt,/Keep the npm example/);
    assert.match(prompt,/Observed · git diff --check · exit 0/);
    assert.doesNotMatch(prompt,/old review/);
    assert.ok(prompt.length<before/5);
  }
});
