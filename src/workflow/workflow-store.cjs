const {restore} = require('./workflow-transitions.cjs');

const key = 'guide.workflow';

function progress(workflow) {
  if (!workflow || workflow.project || workflow.plan) return;
  const {id,chat,codex,task,goal,adaptive,effort,count,counted,stage,reason,review,link} = workflow;
  return {id,chat,codex,task,goal,adaptive,effort,count,counted,stage,reason,review,link};
}

class WorkflowStore {
  /** @type {Promise<void>} */ tail = Promise.resolve();

  constructor(storage, warn) {
    this.storage = storage;
    this.warn = warn;
  }

  load() {
    const current = this.storage.get(key);
    const w = current?.id && progress(current);
    if (w) return Object.assign(w,restore(w));
  }

  save(state) {
    const snapshot = progress(state);
    // Capture before enqueueing. Callers awaiting a write see its failure, while
    // the queue remains available for later saves and explicit clears.
    const write = this.tail.then(() => this.storage.update(key,snapshot));
    this.tail = write.catch(() => this.warn('Unable to save workflow progress.'));
    return write;
  }
}

module.exports = {WorkflowStore};
