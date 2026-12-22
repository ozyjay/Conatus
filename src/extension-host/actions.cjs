const vscode = require('vscode');
const { basename } = require('node:path');
const { asError } = require('../errors.cjs');
const { consentKey } = require('../messages/provider-handlers.cjs');
const { planBenchmark } = require('../usage/plan-benchmark.cjs');

function createAccountActions(context, { auth, providers, assessment, session, chat, workflow, handover, publish },
    cancelCheck) {
  async function signInCodex() {
    if (providers.local) return;
    if (session.active || session.loading || session.loginComplete) return;
    await session.connect();
    if (!session.server || session.server.closed) {
      void vscode.window.showWarningMessage(session.error || 'Connect to Codex first.');
      return;
    }
    if (session.active || session.loginComplete) return;
    const client = session.client;
    try {
      await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,
        title:'Signing in to Codex…', cancellable:true}, async (_, token) => {
        let finish;
        const done = new Promise(resolve => { finish = resolve; });
        let loginId;
        session.loginComplete = result => {
          if (!result.loginId || result.loginId === loginId) finish(result);
        };
        const sub = token.onCancellationRequested(() => finish({cancel:true}));
        try {
          const login = await client.login();
          if (!('loginId' in login && 'authUrl' in login)) throw Error('Missing ChatGPT login details.');
          loginId = login.loginId;
          const url = new URL(login.authUrl);
          if (token.isCancellationRequested || url.protocol !== 'https:' ||
              !await vscode.env.openExternal(vscode.Uri.parse(url.href))) {
            await client.cancelLogin(loginId);
            return;
          }
          const result = await done;
          if (result.cancel) return client.cancelLogin(loginId);
          if (!result.success) throw Error(result.error || 'Sign-in failed.');
          await session.refresh();
          session.error = '';
          publish();
        } finally {
          sub.dispose();
          session.loginComplete = undefined;
        }
      });
    } catch (error) { void vscode.window.showErrorMessage('Codex sign-in failed. ' + asError(error).message); }
  }
  let signingOut = false;

  async function connectChatGPT(enableChecks = false) {
    if (providers.local || signingOut) return;
    if (!context.globalState.get(consentKey)) {
      const choice = await vscode.window.showInformationMessage('Connect Conatus to ChatGPT?', {
        modal: true,
        detail: [
          'Guide sends messages, completed conversation history and attached context to OpenAI. Direct Work replies can enter Guide history. Work sends recent Guide exchanges to its configured Codex provider. Generating a brief with ChatGPT sends selected exchanges.',
          'Web search starts on. Allowing workspace reads shares file excerpts with OpenAI. A reviewed Codex task includes a summary in future Guide requests unless you opt out before running.',
          'Optional ChatGPT Effort Check sends drafts, attached context and excerpts from up to four completed turns. Automatic checks send as you type, before Send.',
          'VS Code stores credentials and account details in local SecretStorage. Conversation text, attachments and command activity stay in workspace history until cleared. Use the Conatus view menu to sign out or clear history.',
        ].join('\n\n'),
      }, 'Continue with ChatGPT', 'Privacy notice');
      if (choice === 'Privacy notice') {
        await vscode.commands.executeCommand('conatus.privacy');
        return;
      }
      if (choice !== 'Continue with ChatGPT') return;
      await context.globalState.update(consentKey, true);
    }
    if (providers.local || signingOut || (enableChecks && providers.checker)) return;
    if (enableChecks) await assessment.enable();
    else await assessment.connect();
    if (assessment.chatModel && !context.globalState.get('chatgpt.welcomed')) {
      await context.globalState.update('chatgpt.welcomed', true);
      const choice = await vscode.window.showInformationMessage('You’re using your ChatGPT plan', {
        modal: true, detail: 'Guide, ChatGPT briefs and ChatGPT Effort Check use your plan. Manage usage in ChatGPT settings.',
      }, 'Got it', 'Manage usage');
      if (choice === 'Manage usage') await manageUsage();
    }
  }

  function manageUsage() {
    return vscode.env.openExternal(vscode.Uri.parse('https://chatgpt.com/settings/usage'));
  }

  function disconnect() {
    workflow.pause('Signed out. Review Guide settings.');
    cancelCheck('signed out');
    chat.stop();
    if (handover.generation?.provider === 'chatgpt') handover.generation.abort();
    assessment.disconnect();
  }

  async function signOut() {
    if (signingOut) return;
    signingOut = true;
    disconnect();
    try {
      const confirmed = await auth.signOut();
      if (confirmed) void vscode.window.showInformationMessage('Signed out of ChatGPT in Conatus.');
      else void vscode.window.showWarningMessage('Signed out locally. Revocation could not be confirmed. Disconnect Conatus in ChatGPT settings.');
    } catch {
      void vscode.window.showErrorMessage('Could not clear the saved ChatGPT connection. Try signing out again.');
    } finally {
      signingOut = false;
    }
  }

  return { signInCodex, signOut, disconnect, connectChatGPT, manageUsage, isSigningOut: () => signingOut };
}

function createWorkspaceActions({ chat, session, workflow, handover, conversation, tasks, metrics, plans }, cancelCheck) {
  async function clearHistory() {
    const choice = await vscode.window.showWarningMessage('Clear Conatus history for this workspace?', {
      modal: true,
      detail: 'This permanently removes local Guide and Work conversations, workflow progress, links, metrics and attachments. Markdown plans in docs/plans remain on disk. Codex CLI threads are stored separately.',
    }, 'Clear history');
    if (choice !== 'Clear history') return;
    if (chat.active || session.active) {
      return vscode.window.showWarningMessage('Finish or stop both replies before clearing history.');
    }
    cancelCheck('history cleared');
    try {
      await workflow.clear();
      await handover.clearHistory();
      await tasks.clear();
      await metrics.clear();
      conversation.open();
    } catch {
      void vscode.window.showErrorMessage('Some history could still be on disk. Try clearing history again.');
    }
  }

  function benchmarkPlan(file) {
    const doc = plans.read(basename(file));
    if (doc.file !== file) throw Error('Choose a saved plan in this workspace.');
    metrics.prune();
    return planBenchmark(doc,metrics.rows);
  }
  return { clearHistory, benchmarkPlan };
}

module.exports = { createAccountActions, createWorkspaceActions };
