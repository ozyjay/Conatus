const vscode = require('vscode');
const { promptRequest } = require('../codex/requests.cjs');
const { CodexSession } = require('../codex/codex-session.cjs');
const { sharedChatGptAuth } = require('../providers/chatgpt-registration.cjs');
const { ChatGptConnection } = require('../providers/chatgpt-assessment.cjs');
const apple = require('../providers/apple-assessment.cjs');
const { workProfile } = require('../providers/local-routing.cjs');
const { replyLocal } = require('../providers/ollama-chat.cjs');
const { assessWithOllama, checkModeWithOllama } = require('../providers/ollama-assessment.cjs');
const { ChatSession } = require('../conversations/chat-session.cjs');
const { Metrics } = require('../usage/metrics.cjs');
const { TaskCoordinator } = require('../workflow/tasks.cjs');
const { Handover } = require('../handover/handover.cjs');
const { ConversationStore } = require('../conversations/conversation-store.cjs');
const { ConversationStream } = require('../conversations/conversation-stream.cjs');
const { localCheckerPreference, restoreLocalChecker, restoreModeChecker, assessmentModelKey, chatModelKey, codexModelKey, localKey, localCheckerKey, modeCheckerKey } = require('../messages/provider-handlers.cjs');
const { preferencePrefix } = require('../messages/extension-messages.cjs');
const { locateCodex, localWorkspace } = require('../runtime/runtime-host.cjs');
const { createGuideFileEdits } = require('../workspace/guide-file-edits.cjs');

const trustedWorkspace = () => vscode.workspace.isTrusted && localWorkspace();
const warn = message => void vscode.window.showWarningMessage(message);

function createProviders(context, { post, log, cancelCheck }) {
  const settings = () => vscode.workspace.getConfiguration('conatus');
  const readLocalChecker = () => settings().inspect(localCheckerKey)?.globalValue;
  const preference = localCheckerPreference({
    globalState: context.globalState,
    read: readLocalChecker,
    write: value => settings().update(localCheckerKey, value, vscode.ConfigurationTarget.Global),
    warn: () => warn('Could not save the Effort Check provider.'),
  });
  let local = context.workspaceState.get(localKey);
  let localChecker = restoreLocalChecker(preference.restore(), apple, assessWithOllama);
  const providers = {
    localModels: [],
    modeChecker: restoreModeChecker(context.globalState.get(modeCheckerKey), apple, checkModeWithOllama),
    get local() { return local; },
    set local(model) { local = model; },
    get checker() { return localChecker; },
    set checker(checker) { localChecker = checker; },
  };
  const accessKey = () => local ? 'ollama.permissions' : 'chat.permissions';

  function publishAssessment() {
    post({
      ...assessment.snapshot(),
      ...(local && {chatModel:local, ollama:local.tag, modelOptions:[], candidateModels:local.automatic ? [] : providers.localModels, enabled:false,
        account:'', error:'', model:'', modelId:'', connecting:false, connectionStatus:''}),
      appleSupported: apple.supported,
      ...(providers.modeChecker && {modeChecker:{provider:providers.modeChecker.provider, model:providers.modeChecker.model}}),
      ...(localChecker && {enabled:true, model:localChecker.model, modelId:localChecker.model,
        localProvider:localChecker.provider}),
    });
  }

  const auth = sharedChatGptAuth({
    secrets: context.secrets,
    openExternal: url => vscode.env.openExternal(vscode.Uri.parse(url)),
  });
  const assessment = new ChatGptConnection(auth, publishAssessment, {
    assessmentModelPreference: context.globalState.get(assessmentModelKey, ''),
    chatModelPreference: context.globalState.get(chatModelKey, ''),
    responseLength: context.globalState.get(preferencePrefix + 'responseLength', 'balanced'),
    log: (event, details) => log.info(event, details),
  });
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (!event.affectsConfiguration('conatus.' + localCheckerKey)) return;
    const checker = restoreLocalChecker(readLocalChecker(), apple, assessWithOllama);
    if (checker?.provider === localChecker?.provider && checker?.model === localChecker?.model) return;
    cancelCheck('Effort Check provider changed');
    localChecker = checker;
    if (checker) assessment.disable();
    else publishAssessment();
  }));
  const connection = {
    get local() { return local; },
    get chatModel() { return local ?? assessment.chatModel; },
    get models() { return local ? (local.automatic ? [] : providers.localModels) : assessment.models; },
    get responseLength() { return assessment.responseLength; },
    reply(model, history, effort, signal, delta, research, onUsage, review, responseLength = assessment.responseLength) {
      if (!local) return assessment.reply(model, history, effort, signal, delta, research, onUsage, review, responseLength);
      return replyLocal(model, history, effort, signal, delta, research, responseLength, onUsage, review);
    },
  };

  return { auth, providers, accessKey, assessment, connection, publishAssessment, saveLocalChecker: preference.save };
}

function createSessions(context, resolver, log, { connection, accessKey, metrics, post, saveChat, saveWork, conversation, workRequests }) {
  const chat = new ChatSession(connection, () => post(chat.snapshot()),
    saveChat, (reason, attempt, details) => log.warn('Chat reply failed', { attempt, reason, ...details }),
    (event, details) => log.info(event, details), {
      workspace: trustedWorkspace,
      editFile: createGuideFileEdits(vscode, context),
      preferences: () => context.workspaceState.get(accessKey()),
      metrics,
      conversationRows: () => conversation.rows('chat'),
      conversationInfo: () => conversation.info('chat'),
      nextConversationTurn: conversation.nextTurn,
    });
  const publish = () => post(codex.snapshot());
  const codex = new CodexSession({
    locate: probe => locateCodex(resolver, probe),
    modelPreference: context.globalState.get(codexModelKey, ''),
    canUseWorkspace: cwd => trustedWorkspace() === cwd,
    version: context.extension.packageJSON.version,
    onChange: publish,
    onSave: saveWork,
    log: (event, details) => log.info(event, details),
    approve: (method, params, item, signal, approvals) =>
      promptRequest(vscode, method, params, item, signal, workRequests.present, approvals),
    ollama: workProfile(connection.local),
    metrics,
    conversationContext: conversation.workContext,
    conversationInfo: () => conversation.info('codex'),
    nextConversationTurn: conversation.nextTurn,
  });
  return { sessions: { chat, codex }, publish };
}

function createExtensionServices(context, resolver, log, { post, postUsage, workRequests, cancelCheck }) {
  const providerServices = createProviders(context, { post, log, cancelCheck });
  const { workspaceState } = context;
  for (const key of ['conversations.chat', 'conversations.codex', 'conversationLinks', 'codex.taskJournal']) {
    if (workspaceState.get(key) !== undefined)
      void workspaceState.update(key, undefined).then(undefined, () => log.warn('Could not remove previous conversation history.'));
  }
  const metrics = new Metrics(workspaceState, postUsage,
    () => warn('Could not update local metrics. Check retention or clear metrics again.'));
  const { sessions, publish } = createSessions(context, resolver, log, {
    connection: providerServices.connection,
    accessKey: providerServices.accessKey, workRequests,
    metrics, post,
    saveChat: (record, revision) => handover.save('chat', record, revision),
    saveWork: record => {
      const first = record.entries[0];
      const guide = first?.attachment?.source === 'chat' ? first.attachment.sourceId : undefined;
      const streamId = codexStore.records.has(codexStore.activeId) ? conversation.id('codex') : guide ?? conversation.id('codex');
      handover.save('codex', {...record, streamId});
    },
    conversation: {
      rows: mode => conversation.rows(mode),
      info: mode => conversation.info(mode),
      workContext: () => conversation.workContext(),
      nextTurn: () => conversation.nextTurn(),
    },
  });
  const { chat, codex: session } = sessions;
  const chatStore = new ConversationStore(workspaceState, 'stream.chat',
    () => log.warn('Could not save Chat conversation history.'));
  const codexStore = new ConversationStore(workspaceState, 'stream.codex',
    () => log.warn('Could not save Codex conversation history.'));
  const handover = new Handover(workspaceState, { chat: chatStore, codex: codexStore },
    sessions, () => log.warn('Could not save conversation links.'), { metrics, post, storageKey:'stream.links' });
  const conversation = new ConversationStream({chat:chatStore, codex:codexStore}, sessions, handover);
  const tasks = new TaskCoordinator(workspaceState, handover, warn, 'stream.tasks');
  conversation.restore(!!providerServices.providers.local);

  return { ...providerServices, chat, session, sessions, publish, metrics,
    chatStore, codexStore, handover, conversation, tasks, workRequests };
}

module.exports = { createExtensionServices };
