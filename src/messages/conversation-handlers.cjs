const { asError } = require('../errors.cjs');
const { historyItems, matchesProvider } = require('../conversations/conversation-history.cjs');
const { startNewConversation } = require('../conversations/new-conversation.cjs');
const { submit } = require('../conversations/submission.cjs');

function createConversationHandlers({
  sessions, connection, chatStore, codexStore, handover, assessment, workflow, plans, tasks,
  post, publish, workflowChanged, signInCodex, cancelAssessment, workspaceState, accessKey,
  isCurrent, vscode, openFile,
}) {
  const { chat, codex: session } = sessions;

  async function openHistory(mode) {
    const target = mode === 'chat' ? chat : session;
    const store = mode === 'chat' ? chatStore : codexStore;
    if (target.active) return;
    const items = historyItems(store.list(), store.activeId, !!connection.local);
    const name = mode === 'chat' ? 'Guide' : 'Work';
    if (!items.length) {
      void vscode.window.showInformationMessage('No saved ' + name + ' conversations yet.');
      return;
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Open a saved ' + name + ' conversation' });
    // The provider or active conversation may have changed while the picker was open.
    if (!picked || target.active || picked.id === store.activeId) return;
    if (!matchesProvider(store.records.get(picked.id), !!connection.local)) return;
    const record = store.open(picked.id);
    if (record) {
      target.restoreConversation(record);
      handover.changed();
    }
  }

  async function projectPlan(openCurrent) {
    try {
      const revision = handover.revision();
      const root = chat.workspace?.();
      const current = workflow?.state;
      const saved = openCurrent && current?.project?.name;
      const missing = saved && current.stage === 'paused' && !plans.locate(saved);
      const reconnect = missing || (saved && current.unavailable);
      const choices = missing ? plans.list(false) : openCurrent ? [] : plans.list();
      if (missing && !choices.length) throw Error('Could not find ' + saved + '. Restore the plan in docs/plans and choose Open plan again.');
      if (!openCurrent && !choices.length) {
        void vscode.window.showInformationMessage('No plans with unchecked milestones are available in docs/plans. Start one in Guide with Review task → Automate → Milestones.');
        return;
      }
      const name = openCurrent && !missing ? saved : await vscode.window.showQuickPick(choices, {
        title:missing ? 'Plan not found · ' + saved : 'Project plans · docs/plans',
        placeHolder:missing ? 'Choose the renamed plan to preview' : 'Choose a plan to preview and continue in Guide',
      });
      if (!name || root !== chat.workspace?.()) return;
      const doc = plans.preview(name);
      const file = await vscode.workspace.openTextDocument(vscode.Uri.file(doc.file));
      await vscode.window.showTextDocument(file,{preview:false,preserveFocus:true});
      if ((openCurrent && !reconnect) || !doc.plan.pending.length) return;
      if (doc.previewOnly) {
        void vscode.window.showInformationMessage('Shorten Decisions and dependencies to 2,000 characters or fewer to continue in Guide.');
        return;
      }
      const action = reconnect ? 'Reconnect plan' : 'Continue in Guide';
      const choice = await vscode.window.showInformationMessage(reconnect ? 'Reconnect this workflow to ' + name + '?' : 'Add the next milestone to Guide for review?',{
        modal:true, detail:doc.plan.pending[0] + (reconnect ? '\n\nChoose only the original plan. The linked conversations will be kept and automation will stay paused.' : '\n\nThe title enters Guide history. You approve each Work run.'),
      },action);
      if (choice !== action || !isCurrent()) return;
      if (root !== chat.workspace?.() || revision !== handover.revision())
        throw Error('Conversation changed. Choose the plan again.');
      if (reconnect) return await workflow.reconnect(current,doc.project);
      workflow?.offer(doc.project);
      handover.post?.({type:'handoverOpen',mode:'chat'});
    } catch (error) {
      void vscode.window.showWarningMessage(asError(error).message);
    }
  }

  async function exportPlan(id) {
    const content = workflow?.exportPlan(id);
    if (!content) return;
    try {
      const document = await vscode.workspace.openTextDocument({language:'markdown',content});
      await vscode.window.showTextDocument(document,{preview:false});
    } catch { void vscode.window.showWarningMessage('Could not open a Markdown copy of this plan.'); }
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
    const accepted = submit(message, connection.chatModel, session.model, sessions, handover);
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
    codexNew: () => startNewConversation(codexStore, session, handover),
    chatNew: () => startNewConversation(chatStore, chat, handover),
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
      if (workspaceState.get('clearedLegacyHistory')) post({ type: 'clearLegacyHistory' });
      post(chat.snapshot());
    },
    conversationHistory({ mode }) {
      if (mode === 'chat' || mode === 'codex') return openHistory(mode);
    },
    workflow(message) {
      if (message.action === 'plans' || message.action === 'openPlan') return projectPlan(message.action === 'openPlan');
      if (message.action === 'export') return exportPlan(message.id);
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
