const { execFileSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { CodexSession } = require('../codex/codex-session.cjs');
const { ChatSession } = require('../conversations/chat-session.cjs');
const { ConversationStore } = require('../conversations/conversation-store.cjs');
const { Handover } = require('../handover/handover.cjs');
const { RuntimeResolver } = require('../runtime/runtime.cjs');
const { workProfile } = require('../providers/local-routing.cjs');
const { Metrics } = require('../usage/metrics.cjs');
const { ProjectPlans } = require('../workflow/project-plans.cjs');
const { TaskCoordinator } = require('../workflow/tasks.cjs');
const { WorkflowApplication } = require('../workflow/application.cjs');
const { version } = require('../../package.json');

function createPlanServices(config, { storage, connection, checker, approve, notify, warn }) {
  const { workspace } = config;
  function liveWorkspace() {
    try { return realpathSync(workspace) === workspace ? workspace : undefined; }
    catch { return undefined; }
  }
  const resolver = new RuntimeResolver(undefined, undefined);
  const plans = new ProjectPlans(liveWorkspace, undefined, () => {
    try {
      const head = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: workspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
      }).trim();
      if (/^[a-f0-9]{40,64}$/.test(head)) return head;
    } catch { /* Plans can also run outside a Git checkout. */ }
    return '';
  });
  const changed = () => queueMicrotask(() => workflow.onChange());
  const metrics = new Metrics(storage, () => {}, warn, {
    readAllowance: () => codex.allowance(),
    readRevision: () => plans.revision(),
  });
  const chat = new ChatSession(connection, changed, (record, revision) => handover.save('chat', record, revision),
    undefined, undefined, { workspace: liveWorkspace, metrics,
      preferences: () => ({root:workspace, web:config.webSearch, files:config.workspaceReads, skills:config.repositorySkills}) });
  const codex = new CodexSession({
    locate: probe => resolver.resolve(workspace, config.codexPath, undefined, probe),
    modelPreference: config.workModel,
    canUseWorkspace: cwd => liveWorkspace() === cwd && cwd === workspace,
    version,
    onChange: changed,
    onSave: record => handover.save('codex', record),
    approve,
    ollama: workProfile(connection.local),
    metrics,
  });
  const chatStore = new ConversationStore(storage, 'chat', warn);
  const codexStore = new ConversationStore(storage, 'codex', warn);
  const handover = new Handover(storage, { chat: chatStore, codex: codexStore },
    { chat, codex }, warn, { metrics, post: () => {} });
  const tasks = new TaskCoordinator(storage, handover, warn);
  const application = new WorkflowApplication(tasks, {
    storage, plans, checker, publish: notify, warn, highWorkModel: config.highWorkModel,
  });
  const { workflow } = application;
  chat.restoreConversation(chatStore.current());
  codex.restoreConversation(codexStore.current());

  async function flush() {
    await Promise.all([workflow.store.tail, tasks.tail, metrics.tail, chatStore.flush(), codexStore.flush()]);
  }
  return { resolver, plans, chat, codex, codexStore, handover, tasks, application, workflow, flush };
}

module.exports = { createPlanServices };
