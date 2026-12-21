const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {editPlan,recordReview} = require('./workflow-plan.cjs');

const limit = 512 * 1024;
const fileName = /^[a-z0-9][a-z0-9_-]{0,119}\.md$/i;
const digest = text => createHash('sha256').update(text).digest('hex');
const line = text => text.replace(/\s+/g,' ').trim();
const changed = 'Project plan changed. Save any edits and reopen the plan before continuing.';
const invalid = 'Check the project plan headings and ordered checklist in docs/plans.';

function parseDocument(text, preview = false) {
  const sections = text.replace(/\r\n/g,'\n').split(/^## (Goal|Milestones|Decisions and dependencies|Next action|Activity)\n/m);
  if (sections.length !== 11 || !/^# [^\n]+$/.test(sections[0].trim()) ||
      sections.filter((_,i) => i % 2).join('|') !== 'Goal|Milestones|Decisions and dependencies|Next action|Activity')
    throw Error(invalid);
  const [heading,goal,list,notes,next,activity] = sections.filter((_,i) => !(i % 2)).map(p => p.trim());
  const previewOnly = notes.length > 2000;
  if (!goal || goal.length > 4000 || (!preview && previewOnly) || !list || next.includes('\n')) throw Error(invalid);
  const completed = [], pending = [];
  const reviews = new Map();
  for (const match of activity.matchAll(/^- (Verified|Outstanding) · (.+)\n- Evidence · (.+)\n- Documentation · (.+)$/gm))
    reviews.set(match[2],{met:match[1] === 'Verified',evidence:match[3],documentation:match[4]});
  for (const row of list.split('\n')) {
    const match = /^- \[([ xX])\] (.{1,300})$/.exec(row);
    if (!match || !match[2].trim()) throw Error(invalid);
    const title = match[2].trim();
    if (match[1] === ' ') pending.push(title);
    else {
      if (pending.length) throw Error(invalid);
      const review = reviews.get(title);
      completed.push({title,...(review?.met ? review : {met:true,evidence:'Marked complete in the project plan.',documentation:'See project plan.'})});
    }
  }
  if (pending.length + completed.length > 30) throw Error(invalid);
  const finding = reviews.get(pending[0]);
  const last = finding && !finding.met ? {title:pending[0],...finding} : undefined;
  return {heading,goal,previewOnly,plan:{completed,pending,notes,last},activity};
}

function reviewLines(items) {
  return items.map(item => [
    '- ' + (item.met ? 'Verified' : 'Outstanding') + ' · ' + item.title,
    '- Evidence · ' + line(item.evidence),
    '- Documentation · ' + line(item.documentation),
  ].join('\n')).join('\n\n');
}

function renderDocument({goal,plan,planTitle = ''}, previous, event) {
  const steps = [...plan.completed.map(item => '- [x] ' + item.title),...plan.pending.map(title => '- [ ] ' + title)];
  const history = previous?.activity ?? reviewLines([...plan.completed,plan.last].filter(Boolean));
  const text = [previous?.heading ?? '# ' + (planTitle || 'Project plan'),'## Goal',goal,'## Milestones',steps.join('\n'),
    '## Decisions and dependencies',plan.notes,'## Next action',plan.pending[0] ?? 'Plan complete',
    '## Activity',history,event].filter(Boolean).join('\n\n') + '\n';
  if (Buffer.byteLength(text) > limit) throw Error('Archive older project plan activity before continuing.');
  const result = parseDocument(text);
  if (result.goal !== goal || result.plan.notes !== plan.notes) throw Error(invalid);
  return text;
}

// Only a filename crosses the workspace boundary. Recheck parents, dirty buffers
// and the exact version read before replacing a document.
class ProjectPlans {
  constructor(root, dirty = file => false, revision = () => '') {
    this.root = root;
    this.dirty = dirty;
    this.revision = revision;
  }

  directory(create = false, archived = false) {
    let dir = this.root();
    if (!dir) throw Error('Open one trusted local folder for project plans.');
    for (const part of (archived ? ['docs','plans','completed'] : ['docs','plans'])) {
      dir = path.join(dir,part);
      if (create && !fs.lstatSync(dir,{throwIfNoEntry:false})) fs.mkdirSync(dir);
      if (!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()) throw Error('Use a local docs/plans directory without symbolic links.');
    }
    return dir;
  }

  list(archiveFinished = true) {
    let dir;
    try { dir = this.directory(); }
    catch (error) {
      const root = this.root();
      if (root && !fs.existsSync(path.join(root,'docs','plans'))) return [];
      throw error;
    }
    const names = [];
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (!entry.isFile() || !fileName.test(entry.name)) continue;
      try {
        const doc = this.preview(entry.name);
        if (doc.plan.pending.length) names.push(entry.name);
        else if (archiveFinished) this.archive(doc.project);
      } catch {
        // An unsaved or unreadable plan should not block the other choices.
      }
    }
    return names.sort();
  }

  read(name) {
    const doc = this.preview(name);
    if (doc.previewOnly) throw Error(invalid);
    return doc;
  }

  locate(name) {
    if (typeof name !== 'string' || !fileName.test(name)) throw Error(invalid);
    const dir = this.directory();
    for (const archived of [false,true]) {
      if (archived && !fs.lstatSync(path.join(dir,'completed'),{throwIfNoEntry:false})) break;
      const file = path.join(archived ? this.directory(false,true) : dir,name);
      if (this.dirty(file)) throw Error(changed);
      const stat = fs.lstatSync(file,{throwIfNoEntry:false});
      if (!stat) continue;
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw Error(changed);
      return {file,archived};
    }
  }

  preview(name) {
    const location = this.locate(name);
    if (!location) throw Error('Could not find ' + name + ' in docs/plans or completed. Check whether it was renamed.');
    const {file,archived} = location;
    const text = fs.readFileSync(file,'utf8');
    if (text.includes('\uFFFD')) throw Error(invalid);
    return {...parseDocument(text,true),file,project:{name,hash:digest(text),archived}};
  }

  check(project) {
    const doc = this.read(project.name);
    if (doc.project.hash !== project.hash) throw Error(changed);
    return doc;
  }

  archive(project) {
    // Never replace an existing archive. Retry on the next listing if the
    // destination is unavailable, without losing a successful review.
    try {
      const doc = this.preview(project.name);
      if (doc.project.hash !== project.hash || doc.project.archived || doc.plan.pending.length) return false;
      const target = path.join(this.directory(true,true),project.name);
      if (this.dirty(target)) return false;
      fs.linkSync(doc.file,target);
      try { fs.unlinkSync(doc.file); }
      catch (error) {
        fs.unlinkSync(target);
        throw error;
      }
      return true;
    } catch { return false; }
  }

  newName(dir, title) {
    const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    let stem = '';
    for (const word of words) {
      if (stem.length + word.length + 1 > 60) break;
      stem = stem ? stem + '-' + word : word;
    }
    if (!stem || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(stem)) stem = 'plan';
    const dirs = [dir];
    if (fs.lstatSync(path.join(dir,'completed'),{throwIfNoEntry:false})) dirs.push(this.directory(false,true));
    for (let i = 1; i <= 1000; i++) {
      const name = stem + (i === 1 ? '' : '-' + i) + '.md';
      if (dirs.every(folder => !fs.lstatSync(path.join(folder,name),{throwIfNoEntry:false}))) return name;
    }
    throw Error('Choose a different project plan title.');
  }

  save(w, event = '', marker = '') {
    const previous = w.project && this.check(w.project);
    if (previous?.project.archived) throw Error(changed);
    // Markdown may have committed before the workspace saved the logged task ID.
    if (marker && previous?.activity.split('\n').includes(marker)) return;
    const planTitle = typeof w.planTitle === 'string' ? line(w.planTitle).slice(0,100) : '';
    const dir = this.directory(true);
    const name = w.project?.name ?? this.newName(dir,planTitle || w.goal);
    const file = path.join(dir,name);
    if (this.dirty(file)) throw Error(changed);
    if (previous && previous.goal === w.goal && previous.plan.notes === w.plan.notes &&
        JSON.stringify(previous.plan.pending) === JSON.stringify(w.plan.pending) && !event) return;
    const text = renderDocument({...w,planTitle},previous,event);
    if (!previous) fs.writeFileSync(file,text,{flag:'wx',mode:0o600});
    else if (digest(text) !== previous.project.hash) {
      const temp = file + '.' + randomUUID() + '.tmp';
      fs.writeFileSync(temp,text,{flag:'wx',mode:fs.statSync(file).mode & 0o777});
      try {
        if (this.check(w.project).file !== file) throw Error(changed);
        fs.renameSync(temp,file);
      } finally { fs.rmSync(temp,{force:true}); }
    }
    w.project = {name,hash:digest(text)};
    if (!w.plan.pending.length) w.project.archived = this.archive(w.project);
  }

  recordWork(w,record) {
    const marker = '<!-- conatus-work:' + digest(record.id) + ' -->';
    let revision;
    try { revision = this.revision(); } catch { /* Git information is optional. */ }
    this.save(w,[
      '### Work · ' + new Date().toISOString(),
      marker,
      'Milestone · ' + w.plan.pending[0],
      revision && 'HEAD at recording · ' + revision,
      record.summary?.split('\n').map(s => '> ' + s).join('\n') || 'Outcome · ' + record.state,
    ].filter(Boolean).join('\n\n'),marker);
  }

  recordReview(w,review) {
    const items = review.milestones ?? [{title:review.milestone.met ? w.plan.completed.at(-1).title : w.plan.pending[0],...review.milestone}];
    this.save(w,[
      '### Guide · ' + review.decision + ' · ' + new Date().toISOString(),
      reviewLines(items),
      review.instructions && 'Proposed task · ' + line(review.instructions).slice(0,1200),
      review.correctionPair && 'Suggested Work settings · ' + review.correctionPair.model + ' · ' +
        review.correctionPair.effort + ' · ' + line(review.correctionPair.reason),
      review.decision === 'blocked' && 'Question · ' + line(review.reply).slice(0,1200),
    ].filter(Boolean).join('\n\n'));
  }
}

// Inline plans use the same edit and evidence rules as Markdown-backed plans.
function preparePlan(plans, config, previous) {
  const updated = {goal:config.goal.trim(),plan:editPlan(config.plan,previous?.plan)};
  if (!updated.plan || !plans) return updated;
  const prepared = {...updated,planTitle:config.planTitle,project:previous?.project};
  plans.save(prepared);
  return prepared;
}

function saveReview(plans, w, review) {
  if (!w.project) return recordReview(w,review);
  const updated = {...w,plan:structuredClone(w.plan)};
  recordReview(updated,review);
  plans.recordReview(updated,review);
  Object.assign(w,updated);
}

module.exports = {ProjectPlans,parseDocument,renderDocument,preparePlan,saveReview};
