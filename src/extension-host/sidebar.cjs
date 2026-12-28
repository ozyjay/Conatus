const vscode = require('vscode');
const { readFile } = require('node:fs/promises');
const { createAssessments } = require('../assessment/assessment-host.cjs');
const { createConversationHandlers } = require('../messages/conversation-handlers.cjs');
const { createProviderHandlers } = require('../messages/provider-handlers.cjs');
const { createMessageHandler } = require('../messages/extension-messages.cjs');
const { qwenProfiles, workProfile } = require('../providers/local-routing.cjs');
const { listLocalModels, assessWithOllama, checkModeWithOllama } = require('../providers/ollama-assessment.cjs');
const { localChatModel } = require('../providers/ollama-chat.cjs');
const apple = require('../providers/apple-assessment.cjs');
const { localWorkspace } = require('../runtime/runtime-host.cjs');
const { openWorkspaceFile } = require('../workspace/workspace-file.cjs');

function createSidebarState() {
  return {
    /** @type {import('vscode').WebviewView | undefined} */
    view: undefined,
    /** @type {((reason: string) => void) | undefined} */
    cancelAssessment: undefined,
    showingMetrics: false,
  };
}

function createSidebarProvider(context, sidebar, log, services, account) {
  const { chat, session, tasks, handover, conversation, codexStore, assessment, metrics, sessions,
    connection, publish, publishAssessment, accessKey, providers, workRequests, saveLocalChecker } = services;
  const { signInCodex, connectChatGPT, manageUsage, isSigningOut } = account;
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  return {
    async resolveWebviewView(view) {
      sidebar.view = view;
      const { webview } = view;
      webview.options = { enableScripts: true, localResourceRoots: [media] };
      const post = data => void webview.postMessage(data);
      const checks = createAssessments({
        webview, log, chat, session, tasks, handover, codexStore, assessment, metrics, conversation, getChecker:() => providers.checker,
        getModeChecker:() => providers.modeChecker, canUseWork:() => !!(vscode.workspace.isTrusted && localWorkspace()),
      });
      const { cancelAssessment } = checks;
      sidebar.cancelAssessment = cancelAssessment;
      const isCurrent = () => sidebar.view === view;
      const { globalState, workspaceState } = context;
      const conversations = createConversationHandlers({
        sessions, connection, conversation, handover, assessment, tasks,
        post, publish, signInCodex, cancelAssessment, workspaceState, accessKey,
        isCurrent, vscode, openFile: (file, line) => openWorkspaceFile(vscode, localWorkspace(), file, line),
      });
      const providerHandlers = createProviderHandlers({
        providers, assessment, checks, sessions, conversation, handover, globalState, workspaceState, saveLocalChecker,
        publish, publishAssessment, post, connectChatGPT, manageUsage, isCurrent, isSigningOut,
        window: vscode.window, progressLocation:vscode.ProgressLocation.Notification, apple, listLocalModels, localChatModel,
        assessWithOllama, checkModeWithOllama, qwenProfiles, workProfile,
      });
      const messages = webview.onDidReceiveMessage(createMessageHandler({
        conversations, providers: providerHandlers, globalState, assessment, post, log, metrics, workRequests,
        setShowingMetrics: visible => { sidebar.showingMetrics = visible; },
      }));
      const visibility = view.onDidChangeVisibility(() => {
        if (!view.visible) cancelAssessment('sidebar hidden');
        else if (sidebar.showingMetrics) metrics.handle({action:'sync'});
      });
      view.onDidDispose(() => {
        cancelAssessment('sidebar disposed');
        visibility.dispose();
        messages.dispose();
        if (sidebar.view === view) {
          sidebar.showingMetrics = false;
          sidebar.cancelAssessment = undefined;
          if (!chat.active) {
            chat.resetAccess('sidebar disposed');
          }
          handover.clear();
          sidebar.view = undefined;
        }
      });
      const html = await readFile(vscode.Uri.joinPath(media, 'index.html').fsPath, 'utf8');
      webview.html = html
        .replace('{{version}}', context.extension.packageJSON.version)
        .replace('{{build}}', process.env.CONATUS_BUILD_NUMBER ?? 'development')
        .replaceAll('{{cspSource}}', webview.cspSource)
        .replace('{{media}}', webview.asWebviewUri(media).toString());
    },
  };
}

module.exports = { createSidebarState, createSidebarProvider };
