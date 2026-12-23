const { submit } = require('../conversations/submission.cjs');

function createConversationHandlers({
  sessions, connection, conversation, handover, assessment, workflow, tasks,
  post, publish, workflowChanged, signInCodex, cancelAssessment, workspaceState, accessKey,
  isCurrent, vscode, openFile,
}) {
  const { chat, codex: session } = sessions;

  async function openHistory() {
    if (chat.active || session.active) return;
    const local = !!connection.local;
    const revision = handover.revision();
    const items = conversation.groups(local).map(({id,label}) => ({id,label,
      description:id === conversation.id('chat') ? 'Current conversation' : undefined}));
    if (!items.length) {
      void vscode.window.showInformationMessage('No saved conversations yet.');
      return;
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Open a saved conversation' });
    if (!picked || !isCurrent() || !!connection.local !== local || handover.revision() !== revision ||
        picked.id === conversation.id('chat')) return;
    const group = conversation.groups(local).find(item => item.id === picked.id);
    if (group) conversation.open(group);
  }

  function send(message) {
    if (message.type === 'codexSend' && typeof message.baseModelId === 'string' &&
        typeof message.modelId === 'string' && typeof message.effort === 'string' &&
        Number.isSafeInteger(message.requestId) && typeof message.draft === 'string' && message.draft.trim())
      return sendSelectedWorkModel(message);
    sendMessage(message);
  }

  async function sendSelectedWorkModel(message) {
    const {conversationRevision, cwd} = session;
    const supported = await session.refreshDraftModel(message.modelId, message.effort, message.baseModelId).catch(() => false);
    if (!isCurrent()) return;
    if (supported && session.conversationRevision === conversationRevision && session.cwd === cwd) return sendMessage(message);
    post({type:'submission', accepted:false, requestId:message.requestId, modelChanged:true});
  }

  function sendMessage(message) {
    const accepted = submit(message, connection.chatModel, session.model, sessions, handover, () => conversation?.ensure());
    if (accepted !== undefined) post({ type: 'submission', accepted, requestId: message.requestId,
      ...(!accepted && message.baseModelId !== undefined && {modelChanged:true}) });
  }

  return {
    chatSend: send,
    codexSend: send,
    codexSync: () => publish(),
    codexSignIn: () => signInCodex(),
    codexConnect: () => session.connect(),
    codexStop: () => session.stop(),
    chatStop: () => chat.stop(),
    conversationNew: () => conversation.open(),
    chatContinue(message) {
      if (!chat.continueReply(message)) post(chat.snapshot());
    },
    chatAccess(message) {
      if (!chat.setAccess(message)) return chat.onChange();
      cancelAssessment('access changed');
      return workspaceState.update(accessKey(), { ...chat.access, root: chat.chosenRoot }).then(
        undefined, () => vscode.window.showWarningMessage('Could not save Guide permissions. Check them when reopening this workspace.'));
    },
    chatSync() {
      if (workflow) post(workflow.snapshot());
      post(chat.snapshot());
    },
    conversationHistory: openHistory,
    workflow(message) {
      return workflow?.handle(message);
    },
    task: message => tasks.handle(message),
    async handover(message) {
      if (connection.local && message.provider === 'chatgpt') return;
      const result = await handover.handle(message, assessment);
      if (result === 'changed') workflowChanged();
    },
    openReference({ index, file, line }) {
      if (chat.workspace?.() && Number.isSafeInteger(index) && typeof file === 'string' &&
          chat.entries[index]?.references?.some(ref => ref.file === file && ref.line === line)) {
        return openFile(file, line);
      }
    },
    openWorkspaceFile: message => openFile(message.path),
  };
}

module.exports = { createConversationHandlers };
