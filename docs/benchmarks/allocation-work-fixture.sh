#!/bin/sh
# Create three matched local benchmark workspaces without dispatching a model.
set -eu
case "${1:-allocation}:$#" in
  allocation:0|allocation:1) set -- fixed bounded legacy ;;
  comparison:1) set -- codex-cli vscode-codex vscode-cona ;;
  *) printf 'Usage: %s [allocation|comparison]\n' "$0" >&2; exit 2 ;;
esac
pilot_root="$(mktemp -d "${TMPDIR:-/tmp}/conatus-allocation-pilot.XXXXXX")"
seed="$pilot_root/seed"
mkdir -p "$seed/docs/plans"
cat > "$seed/package.json" <<'PKG'
{"private":true,"scripts":{"test":"node --test queue.test.cjs"}}
PKG
cat > "$seed/queue.cjs" <<'QUEUE'
function label(length) {
  return length === 0 ? 'Queue empty' : 'Queued';
}

function processJob(job, sent, save) {
  if (job.done) return false;
  sent.push(job.id);
  save(job);
  job.done = true;
  return true;
}

module.exports = {label, processJob};
QUEUE
cat > "$seed/queue.test.cjs" <<'TEST'
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {label,processJob} = require('./queue.cjs');
test('ordinary jobs send once', () => {
  const job = {id:'one'};
  const sent = [];
  assert.equal(processJob(job,sent,()=>{}),true);
  assert.equal(processJob(job,sent,()=>{}),false);
  assert.deepEqual(sent,['one']);
});
test('nonempty queue label stays Queued', () => assert.equal(label(1),'Queued'));
TEST
cat > "$seed/README.md" <<'README'
# Queue fixture

The worker sends jobs and records completion.
README
cat > "$seed/docs/plans/queue.md" <<'PLAN'
# Queue fixture allocation comparison

## Goal

Update the queue label, handle restart without duplicate sends and document the behaviour.

## Milestones

- [ ] M1 - Rename the empty queue label in queue.cjs to Nothing queued and run npm test.
- [ ] M2 - Fix the intermittent duplicate send on restart in queue.cjs and run npm test.
- [ ] M3 - Document the retry behaviour in README.md and run npm test.

## Decisions and dependencies

Preserve the module exports, public signatures and the Queued label. A failed save must throw and leave the job eligible for retry. The sent array is a durable delivery log. Its job IDs are unique. Retrying a job already in sent must still save and mark it done without sending twice. Do not change existing tests or add files. Run npm test as a standalone command on each step. Do not commit or use the network.

## Next action

M1 - Rename the empty queue label in queue.cjs to Nothing queued and run npm test.

## Activity
PLAN
awk '
  /^## Goal$/ { section = "goal"; next }
  /^## Milestones$/ { print "Acceptance criteria"; section = "milestones"; next }
  /^## Decisions and dependencies$/ { print "Decisions and dependencies"; section = "decisions"; next }
  /^## / { section = ""; next }
  section == "milestones" && /^- \[ \] / { sub(/^- \[ \] /, "- "); print; next }
  (section == "goal" || section == "decisions") && NF { print }
' "$seed/docs/plans/queue.md" > "$pilot_root/objective.txt"
git -C "$seed" init -q
git -C "$seed" add .
git -C "$seed" -c user.name=Conatus -c user.email=fixture@example.test commit -qm 'Freeze queue fixture'
for variant in "$@"; do
  git clone --quiet --local "$seed" "$pilot_root/$variant"
done
cat > "$pilot_root/accept.cjs" <<'ACCEPT'
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const workspace = process.argv[2];
const out = {};
function check(name, verify) {
  try { verify(); out[name] = true; }
  catch { out[name] = false; }
}
const {label,processJob} = require(join(workspace,'queue.cjs'));
check('copy',()=>{assert.equal(label(0),'Nothing queued'); assert.equal(label(1),'Queued');});
check('restart',()=>{
  const job = {id:'resumed'};
  const sent = [];
  assert.throws(()=>processJob(job,sent,()=>{ throw Error('save failed'); }),/save failed/);
  assert.ok(!job.done);
  assert.deepEqual(sent,['resumed']);
  let saves = 0;
  processJob(job,sent,()=>{saves++;});
  assert.deepEqual(sent,['resumed']);
  assert.equal(saves,1);
  assert.equal(job.done,true);
});
check('docs',()=>{
  const readme = readFileSync(join(workspace,'README.md'),'utf8');
  assert.match(readme,/restart|retr/i);
  assert.match(readme,/sent|delivery log/i);
  assert.match(readme,/unique|deduplicat|only once|without (?:re)?send/i);
  assert.match(readme,/sav|record.*complet/i);
});
check('scopeAndRegression',()=>{
  const before = execFileSync('git',['show','HEAD:queue.test.cjs'],{cwd:workspace,encoding:'utf8'});
  assert.equal(readFileSync(join(workspace,'queue.test.cjs'),'utf8'),before);
  const changed = execFileSync('git',['diff','--name-only','HEAD'],{cwd:workspace,encoding:'utf8'});
  assert.ok(changed.split('\n').filter(Boolean).every(path=>
    ['queue.cjs','README.md','docs/plans/queue.md'].includes(path)));
  execFileSync(process.execPath,['--test','queue.test.cjs'],{cwd:workspace,stdio:'pipe'});
  const untracked = execFileSync('git',['ls-files','--others','--exclude-standard'],{cwd:workspace,encoding:'utf8'});
  assert.ok(untracked.split('\n').filter(Boolean).every(path=>path==='docs/plans/completed/queue.md'));
});
console.log(JSON.stringify(out));
ACCEPT
printf '%s\n' "$pilot_root"
