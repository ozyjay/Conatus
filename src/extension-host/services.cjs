const vscode = require('vscode');
const { promptRequest } = require('../codex/requests.cjs');
const { CodexSession } = require('../codex/codex-session.cjs');
const { ChatGptAuth } = require('../providers/chatgpt-auth.cjs');
const { ChatGptConnection } = require('../providers/chatgpt-assessment.cjs');
const { briefWithOllama } = require('../providers/ollama-assessment.cjs');
const apple = require('../providers/apple-assessment.cjs');
const { workProfile } = require('../providers/local-routing.cjs');
const { replyLocal } = require('../providers/ollama-chat.cjs');
const { ChatSession } = require('../conversations/chat-session.cjs');
const { Metrics } = require('../usage/metrics.cjs');
const { ProjectPlans } = require('../workflow/project-plans.cjs');
const { WorkflowApplication } = require('../workflow/application.cjs');
const { TaskCoordinator } = require('../workflow/tasks.cjs');
const { Handover } = require('../handover/handover.cjs');
const { ConversationStore } = require('../conversations/conversation-store.cjs');
const { matchesProvider } = require('../conversations/conversation-history.cjs');
const { assessmentModelKey, chatModelKey, codexModelKey, localKey } = require('../messages/provider-handlers.cjs');
const { preferencePrefix } = require('../messages/extension-messages.cjs');
const { locateCodex, localWorkspace } = require('../runtime/runtime-host.cjs');

const trustedWorkspace = () => vscode.workspace.isTrusted && localWorkspace();
const warn = message => void vscode.window.showWarningMessage(message);

function createProviders(context, { post, workflowChanged, log }) {
  let local = context.workspaceState.get(localKey);
  let localChecker;
  const providers = {
    get local() { return local; },
    set local(model) { local = model; },
    get checker() { return localChecker; },
    set checker(checker) { localChecker = checker; workflowChanged(); },
  };
  const accessKey = () => local ? 'ollama.permissions' : 'chat.permissions';

  function publishAssessment() {
    post({
      ...assessment.snapshot(),
      ...(local && {chatModel:local, ollama:local.tag, modelOptions:[], enabled:false,
        account:'', error:'', model:'', modelId:'', connecting:false, connectionStatus:''}),
      appleSupported: apple.supported,
      ...(localChecker && {enabled:true, model:localChecker.model, modelId:localChecker.model,
        localProvider:localChecker.provider}),
    });
  }

  const auth = new ChatGptAuth({
    secrets: context.secrets,
    storagePath: context.globalStorageUri.fsPath,
    openExternal: url => vscode.env.openExternal(vscode.Uri.parse(url)),
  });
  const assessment = new ChatGptConnection(auth, () => { workflowChanged(); publishAssessment(); }, {
    assessmentModelPreference: context.globalState.get(assessmentModelKey, ''),
    chatModelPreference: context.globalState.get(chatModelKey, ''),
    responseLength: context.globalState.get(preferencePrefix + 'responseLength', 'balanced'),
    log: (event, details) => log.info(event, details),
  });
  const connection = {
    get local() { return local; },
    get chatModel() { return local ?? assessment.chatModel; },
    get models() { return local ? [] : assessment.models; },
    reply(model, history, effort, signal, delta, research, onUsage, review) {
      if (!local) return assessment.reply(model, history, effort, signal, delta, research, onUsage, review);
      return replyLocal(model, history, effort, signal, delta, research, assessment.responseLength, onUsage, review);
    },
  };

  function workflowChecker() {
    const selected = localChecker;
    if (selected) return {...selected, verify:selected.provider === 'apple' ? apple.brief :
      (prompt,text,signal,onUsage) => briefWithOllama(selected.model,prompt,text,'',signal,onUsage)};
    return !local && assessment.assessmentEnabled ?
      {provider:'chatgpt', model:assessment.model?.id, assess:(input,signal) => assessment.assess(input,signal)} : undefined;
  }

  return { auth, providers, accessKey, assessment, connection, publishAssessment, workflowChecker };
}

function createProjectPlans() {
  return new ProjectPlans(trustedWorkspace,
    file => vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.fsPath === file),
    () => {
      const git = vscode.extensions.getExtension('vscode.git');
      const root = localWorkspace();
      if (!git?.isActive || !root) return '';
      const commit = git.exports.getAPI(1).getRepository(vscode.Uri.file(root))?.state.HEAD?.commit;
      return /^[a-f0-9]{40,64}$/.test(commit) ? commit : '';
    });
}

function createSessions(context, resolver, log, { connection, accessKey, metrics, post, workflowChanged, saveChat, saveWork }) {
  const chat = new ChatSession(connection, () => { workflowChanged(); post(chat.snapshot()); },
    saveChat, (reason, attempt, details) => log.warn('Chat reply failed', { attempt, reason, ...details }),
    (event, details) => log.info(event, details), {
      workspace: trustedWorkspace,
      preferences: () => context.workspaceState.get(accessKey()),
      metrics,
    });
  const publish = () => post(codex.snapshot());
  const codex = new CodexSession({
    locate: probe => locateCodex(resolver, probe),
    modelPreference: context.globalState.get(codexModelKey, ''),
    canUseWorkspace: cwd => trustedWorkspace() === cwd,
    version: context.extension.packageJSON.version,
    onChange() { workflowChanged(); publish(); },
    onSave: saveWork,
    log: (event, details) => log.info(event, details),
    approve: (...args) => promptRequest(vscode, ...args),
    ollama: workProfile(connection.local),
    metrics,
  });
  return { sessions: { chat, codex }, publish };
}

function createExtensionServices(context, resolver, log, { post, postUsage }) {
  // Session callbacks run after construction. Reconciliation is queued so it sees the restored pair.
  const workflowChanged = () => queueMicrotask(() => workflow.onChange());
  const providerServices = createProviders(context, { post, workflowChanged, log });
  const { workspaceState } = context;
  const plans = createProjectPlans();
  const metrics = new Metrics(workspaceState, postUsage,
    () => warn('Could not update local metrics. Check retention or clear metrics again.'), {
      readAllowance: () => session.allowance(),
      readRevision: () => plans.revision(),
    });
  const { sessions, publish } = createSessions(context, resolver, log, {
    connection: providerServices.connection,
    accessKey: providerServices.accessKey,
    metrics, post, workflowChanged,
    saveChat: (record, revision) => handover.save('chat', record, revision),
    saveWork: record => handover.save('codex', record),
  });
  const { chat, codex: session } = sessions;
  const chatStore = new ConversationStore(workspaceState, 'chat',
    () => log.warn('Could not save Chat conversation history.'));
  const codexStore = new ConversationStore(workspaceState, 'codex',
    () => log.warn('Could not save Codex conversation history.'));
  const handover = new Handover(workspaceState, { chat: chatStore, codex: codexStore },
    sessions, () => log.warn('Could not save conversation links.'), { metrics, post });
  const tasks = new TaskCoordinator(workspaceState, handover, warn);
  const application = new WorkflowApplication(tasks, {
    storage: workspaceState, plans,
    dirtyWorkspace: () => vscode.workspace.textDocuments.some(d => d.isDirty && vscode.workspace.getWorkspaceFolder(d.uri)),
    checker: providerServices.workflowChecker,
    publish: post,
    warn,
  });
  const { workflow } = application;
  // A provider change and conversation writes can finish separately during shutdown.
  for (const store of [chatStore, codexStore]) {
    if (store.activeId && !matchesProvider(store.records.get(store.activeId), !!providerServices.providers.local)) store.startNew();
  }
  chat.restoreConversation(chatStore.current());
  session.restoreConversation(codexStore.current());

  return { ...providerServices, chat, session, sessions, publish, workflowChanged, plans, metrics,
    chatStore, codexStore, handover, tasks, application, workflow };
}

module.exports = { createExtensionServices };
