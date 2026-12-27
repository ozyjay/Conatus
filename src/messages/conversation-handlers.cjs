const { submit } = require('../conversations/submission.cjs');

function createConversationHandlers({
  sessions, connection, conversation, handover, assessment, tasks,
  post, publish, signInCodex, cancelAssessment, workspaceState, accessKey,
  isCurrent, vscode, openFile,
}) {
  const { chat, codex: session } = sessions;

  async function openHistory() {
    if (chat.active || session.active || session.goalRunning || session.goalChange) return;
    const local = !!connection.local;
    const revision = handover.revision();
    const trash = {iconPath:new vscode.ThemeIcon('trash'), tooltip:'Delete conversation'};
    const current = id => id === conversation.id('chat') || id === conversation.id('codex');
    const items = conversation.groups(local).map(({id,label}) => ({id,label,
      description:current(id) ? 'Current conversation' : undefined, buttons:[trash]}));
    if (!items.length) {
      void vscode.window.showInformationMessage('No saved conversations yet.');
      return;
    }
    const picker = vscode.window.createQuickPick();
    picker.title = 'Conversation history';
    picker.placeholder = 'Open a saved conversation or use its delete button';
    picker.items = items;
    /** @type {{id:string, remove:boolean} | undefined} */
    let selection;
    await new Promise(resolve => {
      picker.onDidAccept(() => {
        const item = picker.selectedItems[0];
        if (!item) return;
        selection = {id:item.id, remove:false};
        picker.hide();
      });
      picker.onDidTriggerItemButton(({item}) => {
        selection = {id:item.id, remove:true};
        picker.hide();
      });
      picker.onDidHide(() => resolve(undefined));
      picker.show();
    });
    picker.dispose();
    const stillCurrent = () => isCurrent() && !!connection.local === local && handover.revision() === revision &&
      !chat.active && !session.active && !session.goalRunning && !session.goalChange;
    if (!selection || !stillCurrent()) return;
    const {id, remove} = selection;
    const group = conversation.groups(local).find(item => item.id === id);
    if (!group) return;
    if (!remove) {
      if (id !== conversation.id('chat')) conversation.open(group);
      return;
    }
    const choice = await vscode.window.showWarningMessage('Delete this conversation?', {
      modal:true,
      detail:'“' + group.label + '” and its Guide and Work history will be removed from this workspace. Copies shared with other conversations and Codex CLI threads are stored separately.',
    }, 'Delete conversation');
    if (choice !== 'Delete conversation' || !stillCurrent() ||
        !conversation.groups(local).some(item => item.id === id)) return;
    if (current(id)) cancelAssessment('conversation deleted');
    const ids = conversation.recordIds(id);
    try {
      await Promise.all([tasks.removeConversations(ids), conversation.remove(id, ids)]);
    } catch {
      void vscode.window.showErrorMessage('Could not save the conversation deletion. Some history may still be on disk.');
    }
  }

  function send(message) {
    if (message.type === 'codexSend' && typeof message.baseModelId === 'string' &&
        typeof message.modelId === 'string' && typeof message.effort === 'string' &&
        Number.isSafeInteger(message.requestId) && typeof message.draft === 'string' && (message.draft.trim() || message.images !== undefined))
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
    async codexGoal({action, threadId, effort}) {
      if (isCurrent() && !await session.goalAction(action, threadId, effort)) publish();
    },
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
    chatSync: () => post(chat.snapshot()),
    conversationHistory: openHistory,
    async copyTurn({mode, streamId, turnId, part}) {
      if (!isCurrent() || !['prompt', 'response'].includes(part)) return;
      const turn = conversation.findTurn(mode, streamId, turnId);
      const value = part === 'prompt' ? turn?.entry.draft : turn?.entry.reply;
      if (!value?.trim()) return;
      try {
        await vscode.env.clipboard.writeText(value);
        vscode.window.setStatusBarMessage(part === 'prompt' ? 'Prompt copied' : 'Response copied', 2000);
      } catch {
        void vscode.window.showErrorMessage('Could not copy the message.');
      }
    },
    async deleteTurn({mode, streamId, turnId}) {
      if (!isCurrent() || chat.active || session.active || session.goalRunning || session.goalChange) return;
      const turn = conversation.findTurn(mode, streamId, turnId);
      if (!turn?.record) return;
      const revision = handover.revision();
      const choice = await vscode.window.showWarningMessage('Delete this prompt?', {
        modal:true,
        detail:'The prompt and any response will be removed from Conatus history in this workspace. Codex threads and copies already shared are stored separately.',
      }, 'Delete prompt');
      if (choice !== 'Delete prompt' || !isCurrent() || chat.active || session.active || session.goalRunning || session.goalChange ||
          revision !== handover.revision()) return;
      const current = conversation.findTurn(mode, streamId, turnId);
      if (current?.entry !== turn.entry || current.record !== turn.record) return;
      cancelAssessment('prompt deleted');
      try {
        await conversation.removeTurn(mode, current, tasks);
      } catch {
        void vscode.window.showErrorMessage('Could not save the prompt deletion. Some history may still be on disk.');
      }
    },
    task(message) {
      if (['open','stop','refresh','finish'].includes(message.action)) return tasks.handle(message);
    },
    handover(message) {
      if (connection.local && message.provider === 'chatgpt') return;
      return handover.handle(message, assessment);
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
