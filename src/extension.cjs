const vscode = require('vscode');
const { createRuntime } = require('./runtime/runtime-host.cjs');
const { registerCommands } = require('./messages/commands.cjs');
const { createExtensionServices } = require('./extension-host/services.cjs');
const { createAccountActions, createWorkspaceActions } = require('./extension-host/actions.cjs');
const { createSidebarState, createSidebarProvider } = require('./extension-host/sidebar.cjs');
const { createWorkRequestView } = require('./extension-host/work-requests.cjs');

/** @param {import('vscode').ExtensionContext} context */
function activate(context) {
  const resolver = createRuntime(context);
  const log = vscode.window.createOutputChannel('Conatus', { log: true });
  const sidebar = createSidebarState();
  const post = data => void sidebar.view?.webview.postMessage(data);
  const workRequests = createWorkRequestView(post, () => {
    if (sidebar.view) sidebar.view.show(true);
    else return vscode.commands.executeCommand('conatus.conversation.focus');
  });
  const cancelCheck = reason => sidebar.cancelAssessment?.(reason);
  const services = createExtensionServices(context, resolver, log, {
    post, workRequests, cancelCheck,
    postUsage: data => { if (sidebar.showingMetrics && sidebar.view?.visible) post(data); },
  });
  const { auth, chat, session, assessment, metrics, connection, providers } = services;
  const account = createAccountActions(context, services, cancelCheck);
  const workspace = createWorkspaceActions(services, cancelCheck, context.workspaceState);
  const provider = createSidebarProvider(context, sidebar, log, services, account);

  const expiry = setInterval(() => metrics.prune(), 3600000);
  context.subscriptions.push({ dispose: () => clearInterval(expiry) });
  registerCommands(context, {
    ...workspace, connection, getChecker: () => providers.checker, assessment, session, resolver, log,
    signInCodex: account.signInCodex, signOut: account.signOut,
  });
  context.subscriptions.push(
    auth.onSignOut(account.disconnect),
    log,
    session,
    { dispose() { chat.stop(); assessment.disconnect(); } },
    vscode.workspace.onDidGrantWorkspaceTrust(() => { chat.resetAccess('trust granted'); chat.onChange(); }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      chat.stop();
      chat.resetAccess('workspace changed');
      chat.onChange();
      session.server?.close?.(new Error('The VS Code workspace changed.'));
    }),
    vscode.window.registerWebviewViewProvider('conatus.conversation', provider),
  );
}

module.exports = { activate };
