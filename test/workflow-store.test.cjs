const {test} = require('node:test');
const assert = require('node:assert/strict');
const {WorkflowStore} = require('../src/workflow/workflow-store.cjs');

const key = 'guide.workflow';
const current = {id:'one',chat:'guide',codex:'work',link:'link',task:'task',review:'review',
  stage:'reviewing',reason:'',goal:'Build a tracker',effort:'low',adaptive:true,count:1,counted:true};
function fixture() {
  const values = new Map();
  const warnings = [];
  const storage = {
    get:name => values.get(name),
    async update(name, value) {
      assert.equal(name,key);
      if (value === undefined) values.delete(name);
      else values.set(name,structuredClone(value));
    },
  };
  const open = () => new WorkflowStore(storage,message => warnings.push(message));
  return {values,warnings,storage,open};
}

test('goal progress round-trips without retaining execution authority', async () => {
  const f = fixture();
  assert.equal(f.open().load(),undefined);
  await f.open().save({...current,authorised:true,controller:new AbortController()});
  assert.deepEqual(f.values.get(key),current);
  const state = f.open().load();
  assert.deepEqual(state,{...current,stage:'paused',reason:'Review settings to resume this session.'});
  state.goal = 'Edited copy';
  assert.deepEqual(f.values.get(key),current);
  await f.open().save({...current,stage:'complete'});
  assert.equal(f.open().load().stage,'complete');
  await f.open().save(undefined);
  assert.equal(f.values.has(key),false);
});

test('legacy plan records stay inactive and retain their saved contents', () => {
  const f = fixture();
  for (const value of [{...current,plan:{pending:['List entries']}},{...current,project:{name:'tracker.md'}},
    {otherPlans:[current]}]) {
    f.values.set(key,value);
    assert.equal(f.open().load(),undefined);
    assert.equal(f.values.get(key),value);
  }
});

test('interruption during queued saves exposes only completed writes in submission order', async () => {
  const f = fixture();
  const store = f.open();
  await store.save(current);
  const update = f.storage.update;
  const writes = [];
  const releases = [];
  f.storage.update = async (name,value) => {
    writes.push(value.count);
    await new Promise(resolve => releases.push(() => resolve(undefined)));
    await update(name,value);
  };
  const live = {...current,count:2};
  const first = store.save(live);
  live.count++;
  live.goal = 'Export';
  const second = store.save(live);
  live.goal = 'Later edit';
  await Promise.resolve();
  assert.deepEqual(writes,[2]);
  assert.equal(f.open().load().count,1);
  releases.shift()();
  await first;
  await Promise.resolve();
  assert.deepEqual(writes,[2,3]);
  const interrupted = f.open().load();
  assert.equal(interrupted.count,2);
  assert.equal(interrupted.stage,'paused');
  assert.equal(interrupted.goal,current.goal);
  releases.shift()();
  await second;
  assert.equal(f.open().load().count,3);
  assert.equal(f.open().load().goal,'Export');
});

test('a rejected write warns, rejects its caller and leaves the queue usable', async () => {
  const f = fixture();
  const store = f.open();
  await store.save(current);
  const update = f.storage.update;
  f.storage.update = async () => { throw Error('Disk full'); };
  await assert.rejects(store.save({...current,count:2}),/Disk full/);
  assert.deepEqual(f.warnings,['Unable to save workflow progress.']);
  assert.deepEqual(f.values.get(key),current);
  assert.equal(f.open().load().stage,'paused');
  f.storage.update = update;
  await store.save({...current,count:3});
  assert.equal(f.open().load().count,3);
});
