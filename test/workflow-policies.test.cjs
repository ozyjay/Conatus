const {test} = require('node:test');
const assert = require('node:assert/strict');
const {interpretReview,parseReview,reviewPrompt,reviewReply} = require('../src/workflow/workflow-review.cjs');
const {assessmentPrompt,reviewEffort,supported} = require('../src/workflow/workflow-effort.cjs');

const proposal = {decision:'propose',review:' Ready. ',instructions:' Show entries. '};
const workflow = Object.freeze({goal:'Build a tracker',adaptive:true,effort:'low'});
const model = Object.freeze({efforts:Object.freeze(['low','high'])});

test('Guide proposals and corrections accept fenced JSON and separate instructions from the review', () => {
  for (const [decision,label] of [['propose','Next task'],['correct','Proposed correction']]) {
    const reply = '```json\n' + JSON.stringify({...proposal,decision}) + '\n```';
    assert.deepEqual(interpretReview(reply),{
      decision,proposal:true,instructions:'Show entries.',reply:'Ready.\n\n**' + label + '**\n\nShow entries.',
    });
  }
});

test('blocked and complete replies cannot supply another task', () => {
  for (const decision of ['blocked','complete']) {
    assert.deepEqual(interpretReview(JSON.stringify({...proposal,decision,instructions:''})),
      {decision,proposal:false,reply:'Ready.'});
    assert.equal(interpretReview(JSON.stringify({...proposal,decision})),undefined);
  }
});

test('invalid replies leave the original visible entry untouched', () => {
  for (const reply of [null,'null','oops','[]','{}',...[
    {decision:'approve'},{review:' '},{review:1},{instructions:' '},{instructions:42},
  ].map(change => JSON.stringify({...proposal,...change}))]) {
    assert.equal(interpretReview(reply),undefined);
    const entry = Object.freeze({reply,decision:''});
    parseReview(entry);
  }
});

test('review validation identifies missing instructions for local repair', () => {
  const reply = JSON.stringify({decision:'propose',review:'Add tests.',instructions:''});
  assert.match(reviewReply().issue(reply),/Instructions are required/);
});

test('review prompts include the goal, instructions and result', () => {
  const prompt = reviewPrompt('Build a tracker','Store entries','Checks passed');
  for (const fact of ['Build a tracker','Store entries','Checks passed']) assert.ok(prompt.includes(fact));
});

test('review checks include the goal and enforce the provider draft limit', () => {
  const check = assessmentPrompt({goal:'Build a tracker'},'Store entries','Checks passed');
  assert.equal(check.fitsChecker,true);
  assert.equal(check.rulesInstructions,'Store entries');
  assert.ok(check.draft.includes('Build a tracker'));
  assert.equal(assessmentPrompt({goal:'Tracker'},'Store entries','x'.repeat(32000)).fitsChecker,false);
});

test('adaptive recommendations apply to a single review and fixed effort ignores advice', () => {
  const advice = {effort:'high'};
  assert.deepEqual(reviewEffort(workflow,model,advice),{
    effort:'high',applied:true,recommendation:'high',question:undefined,status:'recommendation',fallback:false,
  });
  assert.deepEqual(reviewEffort({...workflow,adaptive:false},model,advice),{
    effort:'low',applied:false,recommendation:undefined,question:undefined,status:'fixed',fallback:false,
  });
});

test('unsupported or unavailable advice uses the confirmed effort, including model default', () => {
  for (const advice of [null,undefined,{}, {effort:'medium'},{effort:''}]) {
    assert.deepEqual(reviewEffort(workflow,model,advice),{
      effort:'low',applied:false,recommendation:undefined,question:undefined,status:'fallback',fallback:true,
    });
  }
  const defaults = {efforts:[]};
  assert.equal(supported(defaults,''),true);
  assert.equal(supported(defaults,'low'),false);
  assert.equal(reviewEffort({...workflow,effort:''},defaults,{effort:'high'}).effort,'');
});

test('a clarification takes precedence even when the checker also supplies an effort', () => {
  const question = 'Which storage format?';
  for (const advice of [{question},{question,effort:'high'}]) {
    const choice = reviewEffort(workflow,model,advice);
    assert.equal(choice.status,'clarification');
    assert.equal(choice.question,question);
    assert.equal(choice.applied,false);
    assert.equal(choice.fallback,false);
  }
});
