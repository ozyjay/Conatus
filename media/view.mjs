import { byId } from './sidebar.mjs';
import { liveRates } from './usage/live-rates.mjs';
import { usagePanel } from './usage/usage.mjs';
import { createResearch } from './workflow/research.mjs';
import { HandoverView } from './handover/handover.mjs';
import { AssessmentController } from './assessment/assessment-controller.mjs';
import { ModeCheckController } from './assessment/mode-check-controller.mjs';
import { effortLabels } from './assessment/assessment.mjs';
import { responseLengthLabels, validResponseLength } from './response-length.cjs';
import { createDraftController } from './composer/draft-controller.mjs';
import { createSessionController, disconnectedModel } from './composer/session-controller.mjs';
import { Composer } from './composer/composer.mjs';
import { bindPastedImages } from './composer/pasted-images.mjs';
import { createConversation } from './conversation/conversation.mjs';
import { bindWorkRequests } from './conversation/work-requests.mjs';
import { createPreferences, renderRoute } from './settings/preferences.mjs';

const vscode = acquireVsCodeApi();
const help = byId('help');
byId('close-help').onclick = () => help.close();
document.querySelectorAll('button[data-help]').forEach(button => {
  button.addEventListener('click', () => {
    const topic = button.getAttribute('data-help');
    help.querySelectorAll('section').forEach(section => {
      section.hidden = !section.getAttribute('data-topic')?.split(' ').includes(topic ?? '');
    });
    help.showModal();
    help.scrollTop = 0;
  });
  button.closest('dialog')?.addEventListener('close', () => {
    if (help.open) help.close();
  });
});
const assessmentMessages = {
  'too-long': 'Draft exceeds the 32,000-character limit for model checks. Shorten it to check, or send with your current effort.',
  ollama: 'Ollama could not complete the check. Check the local service or choose another model.',
  apple: 'Apple could not complete the check. Check Apple Intelligence in System Settings or use local rules.',
  'apple-context': 'This draft and its context exceed the Apple model’s limit. Shorten the draft or use local rules.',
  cancelled: 'The check was cancelled. You can check again.',
  timeout: 'The check timed out. You can check again.',
  usage: 'ChatGPT plan usage is unavailable. Check your ChatGPT usage settings.',
  'invalid-response': 'The checker returned an invalid recommendation. You can check again.',
  unavailable: 'ChatGPT could not assess the draft. You can check again or send with your current effort.',
};
const saved = /** @type {{mode?:string, draft?:string, briefSettings?:{provider?:string}}} */ (vscode.getState()) ?? {};
const mode = saved.mode === 'codex' ? 'codex' : 'chat';
const post = message => vscode.postMessage(message);
bindWorkRequests(post);
const profile = createPreferences(saved, post);
const { preferences, assessmentTriggers, savePreference, restorePreferences } = profile;
let nextRequestId = 0;
const checks = new AssessmentController(message => vscode.postMessage(message), () => ++nextRequestId);
const modeChecks = new ModeCheckController(post, () => ++nextRequestId);

const composerForm = byId('composer');
const draftField = byId('draft');
const checkOnEnter = byId('check-on-enter');
let enterCheckRevision = 0;
const effortSelect = byId('effort');
const effortSelectionSelect = byId('effort-selection');
const chip = byId('effort-check');
const details = byId('effort-details');
const summary = byId('effort-summary');
const question = byId('effort-question');
const clarifyNext = byId('effort-clarify-next');
const apply = byId('apply-effort');
const applyLength = byId('apply-response-length');
const modeReason = byId('mode-check-reason');
const applyMode = byId('apply-mode');
const switchAndCheck = byId('switch-and-check');
const checkEffort = byId('check-effort');
const modeCheckStatus = byId('mode-check-status');
const send = byId('send');
const stop = byId('stop');
const status = byId('status');
const selectedEffortLabel = effort => effort === 'off' || effort === 'on'
  ? effortLabels[effort] : (effortLabels[effort] ?? 'Default') + ' effort';
const codexStatus = byId('codex-status');
const codexNotice = byId('codex-notice');
const codexSettings = byId('codex-settings');
const codexModelSelect = byId('codex-model');
const codexTaskStatus = byId('codex-task-status');
const retry = byId('codex-retry');
const chatStatus = byId('chat-status');
const chatNotice = byId('chat-notice');
const chatConnect = byId('chat-connect');
const replySettings = byId('reply-settings');
const responseLength = byId('response-length');
const resetLength = byId('reset-draft-response-length');
const settings = byId('settings');
const openSettings = byId('open-settings');
const closeSettings = byId('close-settings');
const usage = usagePanel(post);
let settingsOpener = openSettings;
byId('usage-settings').onclick = () => {
  settingsOpener = byId('usage-settings');
  byId('usage').open = true;
  settings.showModal();
  byId('liveUsage').focus();
};
const rates = liveRates(byId('live-rates'));
const liveUsage = byId('liveUsage');
const workActions = byId('workActions');
workActions.onchange = () => {
  savePreference('workActions', workActions.value);
  renderConversation();
};
function setLiveUsage(value) {
  liveUsage.value = ['text','graph'].includes(value) ? value : 'off';
  rates.configure(liveUsage.value, sessions.chat, sessions.codex);
}
liveUsage.onchange = () => {
  setLiveUsage(liveUsage.value);
  savePreference('liveUsage', liveUsage.value);
};

const appearance = /** @type {const} */ (['spacing', 'palette', 'intensity', 'font', 'fontSize']).map(key => {
  const select = byId(key);
  select.addEventListener('change', () => {
    document.documentElement.dataset[key] = select.value;
    savePreference(key, select.value);
  });
  return select;
});
responseLength.addEventListener('change', () => {
  savePreference('responseLength', responseLength.value);
  composer.resetResponseLength();
});
resetLength.addEventListener('click', () => {
  composer.resetResponseLength();
  responseLength.focus();
});
openSettings.addEventListener('click', () => {
  if (openAdvice || openModeAdvice) closeAdvice(false);
  settings.showModal();
});
closeSettings.addEventListener('click', () => settings.close());
settings.addEventListener('close', () => {
  byId('usage').open = false;
  settingsOpener.focus();
  settingsOpener = openSettings;
});
const chatModelSelect = byId('chat-model');
const refreshControls = {
  chat: {button:byId('refresh-guide-models'), status:byId('guide-refresh-status'), pending:false},
  codex: {button:byId('refresh-work-models'), status:byId('work-refresh-status'), pending:false},
};
for (const [mode, control] of Object.entries(refreshControls)) {
  control.button.onclick = () => {
    control.pending = true;
    control.button.disabled = true;
    control.status.textContent = 'Refreshing models…';
    vscode.postMessage({type:'refreshModels', mode});
  };
}
const assessmentSource = byId('assessment-source');
const assessmentCapabilities = byId('assessment-capabilities');
const assessmentStatus = byId('assessment-status');
const assessmentToggle = byId('assessment-toggle');
const chooseOllama = byId('choose-ollama');
const chooseApple = byId('choose-apple');
const assessmentUsage = byId('assessment-usage');
const assessmentModelField = byId('assessment-model-field');
const assessmentModelSelect = byId('assessment-model');
const assessmentModelUsed = byId('assessment-model-used');
const effortModelUsed = byId('effort-model-used');
const triggerInputs = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name="assessment-trigger"]'));
const checkStatus = byId('effort-check-status');
const newConversation = byId('new-conversation');
const conversationHistory = byId('conversation-history');
const continueReply = byId('continue-reply');
const workBehaviour = byId('work-behaviour');
const implementPlan = byId('implement-plan');
const planToGoal = byId('plan-to-goal');
const goalAction = byId('goal-action');
const pauseGoal = byId('pause-goal');
const goalStatus = {active:'Active', paused:'Paused', blocked:'Blocked', usageLimited:'Usage limit',
  budgetLimited:'Token budget reached', complete:'Complete'};
continueReply.addEventListener('click', () => {
  const { chat, assessment } = sessions;
  if (continueReply.hidden || continueReply.disabled || !assessment.chatModel) return;
  continueReply.disabled = true;
  vscode.postMessage({
    type: 'chatContinue', continuationId: chat.continuationId,
    modelId: assessment.chatModel.id, effort: composer.draftModel ? composer.preferredEffort : composer.effort,
  });
});
const modeInputs = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name="mode"]'));
let openAdvice = null;
let openModeAdvice = null;
/** @type {{mode:string, draft:string} | undefined} */
let pendingSwitchCheck;
let renderedModel;
const handover = new HandoverView({
  preferences: saved.briefSettings, persist,
  post: message => vscode.postMessage(message),
  switchMode(nextMode, draft) {
    if (draft && !composer.draft.trim()) {
      draftField.value = draft;
      composer.edit(draft);
    }
    if (nextMode === composer.mode) composer.scheduleAssessment();
    else switchMode(nextMode);
    persist();
    draftField.focus();
  },
  invalidate: () => {
    composer.draftResponseLength = undefined;
    composer.scheduleAssessment();
    renderConversation();
  },
});

const research = createResearch(post);
const composer = new Composer({
  mode,
  model: disconnectedModel,
  assess: (context, signal) => drafts.assess(context, signal),
  canAssess: () => composer.pendingSubmission?.revision !== composer.revision &&
    !modeChecks.checking && !modeChecks.suggestion,
  onChange: render,
  trigger: assessmentTriggers.local,
});
const sessions = createSessionController({
  composer, settings: profile, post, render,
});
const drafts = createDraftController({
  composer, sessions, checks, handover, post, nextRequestId: () => ++nextRequestId,
  workMode: () => workBehaviour.value,
});
workBehaviour.onchange = () => composer.scheduleAssessment();

function stagePlanAction(behaviour, draft) {
  workBehaviour.value = behaviour;
  draftField.value = draft;
  composer.edit(draft);
  persist();
  draftField.focus();
}

implementPlan.onclick = () => {
  stagePlanAction('', 'Implement the approved plan in this thread and verify its acceptance criteria.');
  drafts.send();
};
planToGoal.onclick = () => stagePlanAction('goal',
  'Implement the approved plan in this thread and verify that all of its acceptance criteria are met.');
goalAction.onclick = () => {
  const {codex} = sessions;
  goalAction.disabled = true;
  post({type:'codexGoal', action:'resume', threadId:codex.goal?.threadId,
    effort:composer.draftModel ? composer.preferredEffort : composer.effort});
};
pauseGoal.onclick = () => {
  pauseGoal.disabled = true;
  post({type:'codexGoal', action:'pause', threadId:sessions.codex.goal?.threadId});
};
const pastedImages = bindPastedImages({
  draft:draftField, preview:byId('pasted-images'), notice:byId('image-notice'), composer, render,
});
const timeline = createConversation({composer, handover, research, draftField, persist, switchMode,
  isPending:() => !!composer.pendingSubmission, post:message => vscode.postMessage(message)});
function renderConversation() {
  const { chat, codex } = sessions;
  timeline.renderConversation({chat, codex, workActions:workActions.value});
}

draftField.value = typeof saved.draft === 'string' ? saved.draft : '';
composer.edit(draftField.value);
persist();
renderConversation();

function render() {
  const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
  const { pendingSubmission, correction } = composer;
  handover.render(composer.mode, chat.busy || codex.busy, !!pendingSubmission);
  const modeChecker = assessment.modeChecker;
  const canCheckMode = composer.draft.trim() && composer.draft.length <= 4000 &&
    pendingSubmission?.revision !== composer.revision && !handover.pending && !composer.images.length && !pastedImages.reading;
  const localSuggestion = canCheckMode ? drafts.suggestGuide() : undefined;
  modeChecks.update(canCheckMode && (modeChecker || localSuggestion) ? {
      checker:modeChecker, localSuggestion, draft:composer.draft, mode:composer.mode,
      streamId:chat.streamId, workStreamId:codex.streamId,
      historyRevision:chat.historyRevision, workHistoryRevision:codex.historyRevision,
      conversationRevision:chat.conversationRevision, workConversationRevision:codex.conversationRevision,
      workspaceAvailable:chat.workspaceAvailable,
    } : undefined);
  if ((modeChecks.checking || modeChecks.suggestion) && (composer.advice || composer.assessmentState === 'checking')) {
    composer.scheduleAssessment();
    return;
  }
  const modeStatus = modeChecker
    ? (modeChecker.provider === 'ollama' ? 'Ollama · ' : '') + modeChecker.model +
      (modeChecks.unavailable ? ' · Check unavailable' : '')
    : 'Off';
  if (modeCheckStatus.textContent !== modeStatus) modeCheckStatus.textContent = modeStatus;
  const isCodex = composer.mode === 'codex';
  const nativeGoal = codex.goal;
  const activeGoal = nativeGoal?.status === 'active';
  const workLocked = codex.busy || codex.goalRunning || codex.goalChanging;
  const workMode = workBehaviour.value;
  const availablePlan = codex.entries.at(-1);
  byId('work-controls').hidden = !isCodex || (!codex.planAvailable && !nativeGoal);
  workBehaviour.disabled = !codex.planAvailable || codex.busy || !!pendingSubmission || activeGoal;
  workBehaviour.options[2].disabled = !codex.goalAvailable;
  implementPlan.hidden = availablePlan?.status !== 'completed' || !availablePlan.plan || !codex.planAvailable;
  planToGoal.hidden = implementPlan.hidden || !codex.goalAvailable;
  implementPlan.disabled = planToGoal.disabled = !codex.model || codex.busy || codex.goalChanging || activeGoal ||
    !!pendingSubmission || changingCodexModel || !!composer.draft.trim() || !!composer.images.length || !!handover.pending;
  byId('goal-controls').hidden = !nativeGoal;
  const goalState = byId('goal-state');
  const objective = nativeGoal ? 'Goal · ' + goalStatus[nativeGoal.status] + ' · ' + nativeGoal.objective : '';
  if (goalState.textContent !== objective) goalState.textContent = objective;
  goalAction.hidden = codex.busy || codex.goalRunning || !nativeGoal || !['active','paused','blocked','usageLimited'].includes(nativeGoal.status);
  pauseGoal.hidden = codex.busy || !activeGoal;
  goalAction.disabled = pauseGoal.disabled = !codex.model || !codex.goalAvailable || codex.goalChanging || !!pendingSubmission || changingCodexModel;
  goalAction.textContent = 'Resume goal';
  const finish = byId('finish-guided');
  const taskId = isCodex && codex.entries?.findLast(entry => entry.taskId)?.taskId;
  const task = taskId && chat.tasks?.find(record => record.id === taskId && record.state === 'completed');
  finish.hidden = !task || codex.busy;
  finish.disabled = chat.busy || !!pendingSubmission || !!handover.pending;
  finish.onclick = () => vscode.postMessage({type:'task', action:'finish', id:taskId});
  const session = isCodex ? codex : chat;
  const model = isCodex ? codex.model : assessment.chatModel;
  renderRoute({modeInputs, correction, composer, chat, codex});
  usage.activity(chat.busy, codex.busy);
  if (renderedModel !== composer.model) {
    const options = composer.model.efforts.map(effort => new Option(effortLabels[effort], effort));
    if (model && !options.length) options.push(new Option('Default', ''));
    effortSelect.replaceChildren(...options);
    renderedModel = composer.model;
  }
  effortSelect.value = composer.effort;
  const effortSelection = preferences.selection === 'manual' ? 'manual' : 'recommendations';
  effortSelect.hidden = effortSelection !== 'manual';
  effortSelectionSelect.value = effortSelection;
  effortSelect.disabled = !composer.model.efforts.length;
  effortSelect.title = model && effortSelect.disabled
    ? 'Uses the default for this model'
    : 'Thinking effort';
  draftField.placeholder = !isCodex ? 'Ask Cona…' : workMode === 'plan' ? 'Describe what to plan…'
    : workMode === 'goal' ? 'Describe the outcome Codex should verify…' : 'Give Cona a workspace task…';
  pastedImages.render();
  send.disabled = pastedImages.reading || !drafts.canSend();
  send.hidden = session.busy;
  const local = assessment.ollama;
  const destination = isCodex ? 'Codex' : local ? 'Ollama' : 'ChatGPT';
  const sendLabel = isCodex && workMode === 'goal' ? nativeGoal ? 'Replace goal' : 'Start goal' : 'Send to ' + destination;
  const lengthLabel = composer.draftResponseLength && responseLengthLabels[composer.draftResponseLength];
  send.title = [sendLabel, composer.draftModel?.name, selectedEffortLabel(composer.effort),
    lengthLabel && lengthLabel + ' response'].filter(Boolean).join(' · ');
  send.setAttribute('aria-label', sendLabel);
  stop.hidden = !send.hidden;
  stop.disabled = session.stopping;
  const stopLabel = isCodex && (activeGoal || codex.entries.at(-1)?.workMode === 'goal') ? 'Pause goal' : 'Stop ' + destination;
  stop.title = stopLabel;
  stop.setAttribute('aria-label', stopLabel);
  newConversation.disabled = chat.busy || codex.busy || codex.goalRunning || codex.goalChanging || !!pendingSubmission;
  conversationHistory.disabled = newConversation.disabled;
  continueReply.hidden = isCodex || session.busy || !Number.isSafeInteger(chat.continuationId);
  continueReply.disabled = !model || !!pendingSubmission || changingChatModel;
  continueReply.title = model
    ? 'Continue this reply with ' + model.name + ' · ' + selectedEffortLabel(composer.draftModel ? composer.preferredEffort : composer.effort)
    : 'Connect to ChatGPT to continue';
  timeline.updateControls();
  codexStatus.hidden = !isCodex;
  const login = byId('codex-login');
  login.hidden = !codex.needsLogin;
  login.onclick = () => vscode.postMessage({type:'codexSignIn'});
  codexSettings.hidden = !!local || !isCodex || !codex.model;
  const pick = byId('local-provider');
  const reset = byId('default-provider');
  reset.hidden = !local;
  pick.disabled = reset.disabled = !!(chat.busy || workLocked || codex.loading || assessment.connecting || pendingSubmission);
  pick.textContent = local ? 'Change Ollama model' : 'Use Ollama';
  byId('provider-name').textContent = local
    ? 'Ollama · ' + local + '. Local inference. Codex tools and commands can still use the network.'
    : 'ChatGPT and configured Codex';
  byId('chat-model-field').hidden = !!local;
  refreshControls.chat.button.disabled = !!(refreshControls.chat.pending || assessment.connecting || chat.busy || changingChatModel || pendingSubmission);
  refreshControls.codex.button.disabled = !!(refreshControls.codex.pending || codex.loading || workLocked || changingCodexModel || pendingSubmission);
  byId('chat-plan').hidden = !!local;
  codexModelSelect.disabled = workLocked || changingCodexModel || !!pendingSubmission;
  codexModelSelect.value = isCodex && composer.draftModel && codex.modelOptions?.some(option => option.id === composer.model.id)
    ? composer.model.id ?? '' : codex.modelPreference ?? '';
  chatModelSelect.value = !isCodex && composer.draftModel && assessment.modelOptions?.some(option => option.id === composer.model.id)
    ? composer.model.id ?? '' : assessment.chatModelPreference ?? '';
  for (const [id, mode] of /** @type {const} */ ([['guide-reset-draft-model','chat'],['work-reset-draft-model','codex']])) {
    byId(id).hidden = composer.mode !== mode || !composer.draftModel;
    byId(id).disabled = !!pendingSubmission;
    byId(id).onclick = () => sessions.useMode(mode);
  }
  const taskStatus = codex.busy ? codex.taskStatus || 'Waiting for Codex…' : '';
  if (codexTaskStatus.textContent !== taskStatus) codexTaskStatus.textContent = taskStatus;
  codexTaskStatus.hidden = !taskStatus;
  codexStatus.dataset.state = codex.error ? 'error' : codex.model ? 'ready' : 'loading';
  const unavailable = codex.modelPreference && codex.modelPreference !== codex.model?.id
    ? codex.modelPreference : codex.model?.unavailableModel;
  const fallback = unavailable ? ' (' + unavailable + ' unavailable)' : '';
  const notice = codex.error || (codex.loading ? 'Connecting to Codex…'
    : codex.model ? 'Codex task model · ' + codex.model.name + fallback : '');
  if (codexNotice.textContent !== notice) codexNotice.textContent = notice;
  codexNotice.hidden = !!codex.model && !codex.error && !fallback;
  retry.hidden = !!codex.model || codex.loading || !codex.error;
  chatStatus.hidden = isCodex;
  research.render(chat, codex, !isCodex && !!assessment.chatModel);
  chatStatus.dataset.state = assessment.error ? 'error' : assessment.chatModel ? 'ready' : 'loading';
  const chatLabel = local ? 'Ollama · ' + local : assessment.error || (assessment.chatModel ? 'Using ChatGPT plan'
    : assessment.connectionStatus || 'Connect your ChatGPT account to send messages.');
  if (chatNotice.textContent !== chatLabel) chatNotice.textContent = chatLabel;
  chatConnect.hidden = !!assessment.chatModel;
  byId('chat-usage').hidden = !!local || !assessment.chatModel;
  chatNotice.hidden = !!assessment.chatModel && !assessment.error;
  replySettings.hidden = isCodex || !assessment.chatModel;
  responseLength.disabled = chat.busy || !!pendingSubmission;
  resetLength.hidden = !composer.draftResponseLength;
  resetLength.disabled = responseLength.disabled;
  chatModelSelect.disabled = chat.busy || changingChatModel || !!pendingSubmission;
  chatConnect.textContent = assessment.connecting ? 'Cancel connection' : 'Continue with ChatGPT';
  renderAssessmentSource();
  renderAdvice();
  checkSwitchedDraft();
}

function renderAssessmentSource() {
  const { assessment } = sessions;
  const { enabled, connecting, connectionStatus, model, account, error } = assessment;
  const { localProvider } = assessment;
  const source = !enabled ? 'Local rules'
    : localProvider === 'ollama' ? 'Ollama · ' + model
    : localProvider === 'apple' ? 'Apple Foundation Models'
    : ['ChatGPT', model].filter(Boolean).join(' · ');
  const label = 'Effort Check · ' + source;
  if (assessmentSource.textContent !== label) assessmentSource.textContent = label;
  const guide = composer.mode === 'chat';
  const modelRole = guide ? 'reply' : 'task';
  const modelAdvice = 'Model checks can suggest a different ' + modelRole + ' model for this draft when an eligible alternative is available.';
  const capabilities = !enabled
    ? 'Built-in rules check drafts on this device. They suggest ' + (guide
      ? 'effort and response length for your current Guide model. ' : 'effort for your current Work model. ') + modelAdvice
    : 'A model considers your draft, attachments and recent turns' + (localProvider ? ' on this device. ' : '. ') + modelAdvice;
  if (assessmentCapabilities.textContent !== capabilities) assessmentCapabilities.textContent = capabilities;
  const button = enabled ? 'Use local rules' : connecting ? 'Cancel connection' : 'Use ChatGPT for checks';
  if (assessmentToggle.textContent !== button) assessmentToggle.textContent = button;
  assessmentToggle.hidden = !!assessment.ollama && !enabled;
  chooseOllama.hidden = !!connecting || (enabled && localProvider !== 'ollama');
  chooseApple.hidden = !assessment.appleSupported || !!connecting || enabled;
  assessmentUsage.hidden = !enabled || !!localProvider;
  assessmentModelField.hidden = !enabled || !!localProvider;
  byId('compare-checkers').hidden = assessmentModelField.hidden || !!assessment.ollama;
  byId('compare-checkers').disabled = !!connecting || (assessment.modelOptions?.length ?? 0) < 2;
  byId('assessment-disclosure').hidden = !!localProvider || !!assessment.ollama;
  for (const input of triggerInputs) input.checked = input.value === composer.assessmentTrigger;
  byId('check-on-enter-setting').hidden = composer.assessmentTrigger !== 'manual';
  checkOnEnter.checked = preferences.checkOnEnter === true;
  const notice = (!localProvider && (error || connectionStatus)) || (composer.assessmentState === 'noAdvice' && assessmentMessages[checks.error]) ||
    (enabled && !localProvider ? ['Using ChatGPT plan', account].filter(Boolean).join(' · ') : '');
  if (assessmentStatus.textContent !== notice) assessmentStatus.textContent = notice;
  let modelUsed = '';
  if (enabled && composer.assessmentState === 'checking') modelUsed = 'Checking with ' + assessment.model + '…';
  if (enabled && ['ready', 'noAdvice'].includes(composer.assessmentState)) modelUsed = checkedModelLabel();
  if (assessmentModelUsed.textContent !== modelUsed) assessmentModelUsed.textContent = modelUsed;
}

function checkedModelLabel() {
  if (!checks.result) return '';
  const { responseModel, requestedModel, contextTurns, contextSource } = checks.result;
  const model = responseModel === requestedModel?.id ? requestedModel?.name : responseModel;
  const attribution = model ? 'Checked by ' + model : 'Model used unavailable';
  const request = requestedModel && responseModel !== requestedModel.id ? ' · Requested ' + requestedModel.name : '';
  const context = contextTurns === undefined || (!contextTurns && contextSource) ? '' : contextTurns === 0 ? ' · Draft only'
    : ' · ' + contextTurns + (contextTurns === 1 ? ' recent turn' : ' recent turns');
  return attribution + request + context +
    (contextSource ? ' · Context from ' + (contextSource === 'chat' ? 'Guide' : 'Work') : '');
}

function persist() {
  vscode.setState({
    mode: composer.mode,
    draft: composer.draft,
    briefSettings: handover.preferences,
  });
}

function currentResponseLength() {
  return composer.draftResponseLength ?? preferences.responseLength ?? 'balanced';
}

/** @param {typeof composer.model | undefined} model @param {string} effort */
function recommendationLabel(model, effort) {
  return [model?.name || model?.id, effortLabels[effort]].filter(Boolean).join(' · ');
}

function renderAdvice() {
  const { advice } = composer;
  const modeAdvice = modeChecks.suggestion;
  const manual = composer.assessmentTrigger === 'manual' && !!composer.draft.trim() && !composer.images.length;
  const checking = modeChecks.checking || composer.assessmentState === 'checking';
  const checked = composer.assessmentState === 'noAdvice';
  const failure = checked ? assessmentMessages[checks.error] : '';
  const unratedLocal = checked && manual && !sessions.assessment.enabled && !checks.error;
  const chipHadFocus = document.activeElement === chip;
  chip.hidden = !modeAdvice && (unratedLocal || (checked && checks.error === 'too-long') || (!advice && !manual && !failure && !checking));
  chip.disabled = composer.mode === 'chat' ? sessions.changingChatModel : sessions.changingCodexModel;
  if ((openAdvice && openAdvice !== advice) || (openModeAdvice && openModeAdvice !== modeAdvice)) closeAdvice(false);
  let text = 'Check draft';
  let announcement = '';
  if (advice) {
    const label = effortLabels[advice.effort];
    const recommended = composer.recommendedModel(advice);
    const modelChange = recommended && recommended.id !== composer.model.id;
    if (advice.question) text = 'Clarify goal';
    else if (modelChange) text = 'Suggest model';
    else if (composer.mode === 'chat' && advice.responseLength && (!advice.effort || advice.effort === composer.effort) &&
        advice.responseLength !== currentResponseLength()) text = 'Suggest ' + responseLengthLabels[advice.responseLength];
    else if (!advice.effort) text = responseLengthLabels[advice.responseLength] + ' fits';
    else text = advice.effort === composer.effort ? label + ' fits' : 'Suggest ' + label;
    announcement = advice.effort ? 'Suggest ' + recommendationLabel(recommended, advice.effort) + '.' : text + '.';
    if (advice.effort && composer.mode === 'chat' && advice.responseLength) {
      announcement += ' Response length ' + responseLengthLabels[advice.responseLength] + '.';
    }
  } else if (checking) {
    text = modeChecks.checking ? 'Checking mode…' : 'Checking…';
    announcement = modeChecks.checking ? 'Checking which mode fits.' : 'Checking draft.';
  } else if (unratedLocal) {
    announcement = 'Local rules found no suggestion. Edit the draft or send with the current effort.';
  } else if (checked && (manual || failure)) {
    text = 'Check again';
    announcement = failure || 'No effort suggestion for this draft.';
  }
  if (modeAdvice) {
    text = 'Suggest ' + (modeAdvice.mode === 'codex' ? 'Work' : 'Guide');
    announcement = text + '.';
  }
  if (chip.textContent !== text) chip.textContent = text;
  chip.title = modeAdvice ? announcement : checked && !checks.error ? 'No effort suggestion for this draft' : advice ? announcement : text;
  chip.setAttribute('aria-label', advice || modeAdvice ? announcement : text);
  if (checking && !modeAdvice) chip.setAttribute('aria-disabled', 'true');
  else chip.removeAttribute('aria-disabled');
  if (advice || modeAdvice) {
    chip.setAttribute('aria-controls', 'effort-details');
    chip.setAttribute('aria-expanded', String(!!(openAdvice || openModeAdvice)));
  } else {
    chip.removeAttribute('aria-controls');
    chip.removeAttribute('aria-expanded');
  }
  if (openAdvice) {
    apply.hidden = !openAdvice.effort ||
      (openAdvice.effort === composer.effort && composer.recommendedModel(openAdvice)?.id === composer.model.id);
    apply.disabled = chip.disabled;
    const length = composer.mode === 'chat' && validResponseLength(openAdvice.responseLength) ? openAdvice.responseLength : undefined;
    applyLength.hidden = !length || length === currentResponseLength();
    applyLength.disabled = chip.disabled || !!composer.pendingSubmission;
    applyLength.textContent = length ? 'Use ' + responseLengthLabels[length].toLowerCase() + ' response length' : '';
  }
  checkEffort.disabled = checking || chip.disabled;
  if (chip.hidden && chipHadFocus) draftField.focus();
  checkStatus.classList.toggle('visually-hidden', !failure && !unratedLocal);
  const statusText = modeAdvice || manual || failure || checking ? announcement : '';
  if (checkStatus.textContent !== statusText) checkStatus.textContent = statusText;
}

function openDetails(selected = false) {
  openModeAdvice = modeChecks.suggestion;
  openAdvice = openModeAdvice ? null : composer.advice;
  if (!openAdvice && !openModeAdvice) return;
  modeReason.hidden = applyMode.hidden = !openModeAdvice;
  modeReason.textContent = openModeAdvice?.reason ?? '';
  applyMode.textContent = 'Switch to ' + (openModeAdvice?.mode === 'codex' ? 'Work' : 'Guide');
  switchAndCheck.hidden = !openModeAdvice || composer.assessmentTrigger !== 'manual';
  applyMode.classList.toggle('primary', switchAndCheck.hidden);
  checkEffort.hidden = !openModeAdvice;
  checkEffort.textContent = composer.mode === 'codex' ? 'Check in Work' : 'Check in Guide';
  if (!openAdvice) {
    byId('effort-title').textContent = openModeAdvice?.mode === 'codex' ? 'Cona suggests Work' : 'Cona suggests Guide';
    effortModelUsed.hidden = summary.hidden = question.hidden = clarifyNext.hidden = apply.hidden = applyLength.hidden = true;
    details.hidden = false;
    renderAdvice();
    return;
  }
  const model = composer.recommendedModel(openAdvice);
  const modelChange = model && model.id !== composer.model.id;
  const modelCheck = sessions.assessment.enabled;
  const recommendation = openAdvice.effort ? recommendationLabel(model, openAdvice.effort) : '';
  byId('effort-title').textContent = openAdvice.effort
    ? (selected ? 'Selected ' : 'Cona suggests ') + recommendation
    : openAdvice.question ? 'Cona has a question' : 'Cona suggests ' + responseLengthLabels[openAdvice.responseLength];
  summary.replaceChildren();
  const localAttribution = checks.result?.contextSource ? 'Checked using local rules and the attached brief'
    : 'Checked using local rules for your selected model';
  effortModelUsed.textContent = modelCheck ? checkedModelLabel() || 'Checked with a model' : localAttribution;
  effortModelUsed.hidden = !effortModelUsed.textContent;
  question.hidden = !openAdvice.question;
  question.textContent = openAdvice.question ?? '';
  clarifyNext.hidden = !openAdvice.question;
  clarifyNext.textContent = composer.assessmentTrigger !== 'manual' ? 'Answer the question in your draft to check it again.'
    : checkOnEnter.checked ? 'Edit your draft, then press Enter or select Check draft.'
    : 'Edit your draft, then select Check draft again.';
  if (!openAdvice.question) {
    const effortAdvice = openAdvice.effort ? openAdvice : undefined;
    const factors = effortAdvice?.factors ?? [];
    const explainsModelChoice = modelCheck && effortAdvice &&
      composer.candidateModels.some(candidate => candidate.id !== composer.model.id);
    const reasons = explainsModelChoice ? [...new Set([openAdvice.reason, ...factors])] : factors;
    for (const [name, value] of [
      ...(openAdvice.effort && modelChange ? [[composer.mode === 'chat' ? 'Current reply model' : 'Current task model', composer.model.name ?? composer.model.id]] : []),
      ...(openAdvice.effort ? [['Current effort', effortLabels[composer.effort] ?? 'Default']] : []),
      ...(composer.mode === 'chat' && openAdvice.responseLength ? [
        ['Current response length', responseLengthLabels[currentResponseLength()]],
        ['Suggested response length', responseLengthLabels[openAdvice.responseLength]],
      ] : []),
      ['Purpose', openAdvice.purpose],
      ['Suggested action', effortAdvice?.interaction],
      ['Work', openAdvice.work],
      [explainsModelChoice ? 'Why this model and effort' : openAdvice.effort ? 'Why ' + effortLabels[openAdvice.effort] : 'Reason',
        reasons.filter(Boolean).join(' • ') || openAdvice.reason],
    ]) {
      if (!value) continue;
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      const group = document.createElement('div');
      term.textContent = name;
      description.textContent = value;
      group.append(term, description);
      summary.append(group);
    }
    apply.textContent = 'Use ' + recommendation;
  }
  summary.hidden = !!openAdvice.question;
  details.hidden = false;
  chip.setAttribute('aria-expanded', 'true');
  renderAdvice();
}

function closeAdvice(restoreFocus) {
  const focusInside = details.contains(document.activeElement);
  openAdvice = null;
  openModeAdvice = null;
  details.hidden = true;
  chip.setAttribute('aria-expanded', 'false');
  if (restoreFocus || focusInside) (chip.hidden ? draftField : chip).focus();
}

function connect() {
  vscode.postMessage({ type: 'codexConnect' });
}

function updateCodexPicker(data) {
  const { codex } = sessions;
  const { modelOptions = [], modelPreference = '', automaticModel } = data;
  if (automaticModel !== codex.automaticModel || modelPreference !== codex.modelPreference ||
      JSON.stringify(modelOptions) !== JSON.stringify(codex.modelOptions)) {
    const options = modelOptions.map(({ id, name }) => new Option(name, id));
    if (modelPreference && !modelOptions.some(option => option.id === modelPreference)) {
      const missing = new Option('Using ' + automaticModel, modelPreference);
      missing.disabled = true;
      options.push(missing);
    }
    codexModelSelect.replaceChildren(
      new Option(automaticModel ? 'Automatic (' + automaticModel + ')' : 'Automatic', ''),
      ...options,
    );
  }
  codexModelSelect.value = modelPreference;
}

window.addEventListener('message', ({ data }) => {
  if (data?.type === 'usageState') return usage.receive(data);
  if (data?.type === 'taskError') return handover.receive({type:'handoverError',error:data.error});
  if (data?.type === 'composerPreferences') {
    restorePreferences(data.preferences);
    for (const select of appearance) {
      select.value = preferences[select.id] ?? select.options[0].value;
      if (!select.value) select.selectedIndex = 0;
      document.documentElement.dataset[select.id] = select.value;
    }
    responseLength.value = preferences.responseLength ?? 'balanced';
    sessions.refreshPreferences();
    setLiveUsage(preferences.liveUsage);
    workActions.value = ['inline','hidden'].includes(preferences.workActions) ? preferences.workActions : 'grouped';
    renderConversation();
    handover.request('sync');
    vscode.postMessage({ type: 'assessmentSync' });
    vscode.postMessage({ type: 'codexSync' });
    vscode.postMessage({ type: 'chatSync' });
    if (composer.mode === 'codex') connect();
    if (composer.mode === 'chat') vscode.postMessage({ type: 'chatRestore' });
  } else if (data?.type?.startsWith('handover')) {
    handover.receive(data);
    render();
    if (data.type === 'handoverAttached') renderConversation();
  } else if (data?.type === 'modelsRefreshed' && (data.mode === 'chat' || data.mode === 'codex')) {
    const control = data.mode === 'chat' ? refreshControls.chat : refreshControls.codex;
    control.pending = false;
    control.status.textContent = data.ok ? 'Model list refreshed.' : 'Could not refresh models. Try again.';
    render();
  } else if (data?.type === 'assessmentState') {
    const { assessment } = sessions;
    const options = data.modelOptions ?? [];
    const catalogueChanged = JSON.stringify(data.modelOptions) !== JSON.stringify(assessment.modelOptions);
    if (data.automaticModel !== assessment.automaticModel || catalogueChanged) {
      assessmentModelSelect.replaceChildren(
        new Option(data.automaticModel ? 'Automatic (' + data.automaticModel + ')' : 'Automatic', ''),
        ...options.map(({ id, name }) => new Option(name, id)),
      );
    }
    if (catalogueChanged || data.chatModelPreference !== assessment.chatModelPreference) {
      const replyOptions = options.map(({ id, name }) => new Option(name, id));
      const automatic = options[0];
      if (automatic && data.chatModelPreference && !options.some(({ id }) => id === data.chatModelPreference)) {
        const missing = new Option('Saved model unavailable · Using ' + automatic.name, data.chatModelPreference);
        missing.disabled = true;
        replyOptions.push(missing);
      }
      chatModelSelect.replaceChildren(
        new Option(automatic ? 'Automatic (' + automatic.name + ')' : 'Automatic', ''),
        ...replyOptions,
      );
    }
    assessmentModelSelect.value = data.modelPreference ?? '';
    handover.setAccount(data);
    sessions.updateAssessment(data);
  } else if (data?.type === 'chatModelSelected') {
    sessions.chatModelSelected();
  } else if (data?.type === 'assessmentResult') {
    if (checks.receive(data) && data.error === 'usage') /** @type {HTMLDetailsElement} */ (assessmentSource.closest('details')).open = true;
  } else if (data?.type === 'modeCheckResult') {
    if (modeChecks.receive(data)) {
      render();
      if (composer.assessmentTrigger === 'automatic') void composer.checkDraft();
    }
  } else if (data?.type === 'codexState') {
    if ((data.conversationRevision !== sessions.codex.conversationRevision && !composer.pendingSubmission) ||
        (workBehaviour.value === 'goal' && data.goalAvailable === false)) workBehaviour.value = '';
    updateCodexPicker(data);
    rates.observe('Work', data);
    if (!data.loading && data.error && pendingSwitchCheck?.mode === 'codex') pendingSwitchCheck = undefined;
    sessions.updateCodex(data);
    renderConversation();
  } else if (data?.type === 'chatState') {
    rates.observe('Guide', data);
    sessions.updateChat(data);
    renderConversation();
  } else if (data?.type === 'submission') {
    if (!drafts.acknowledge(data)) return;
    if (data.accepted) {
      if (draftField.value !== composer.draft) draftField.value = composer.draft;
      persist();
      if (document.activeElement === document.body || document.activeElement === send) draftField.focus();
    }
    if (!data.accepted) status.textContent = data.modelChanged
      ? 'The selected model and effort are unavailable. Review the selection and try again.'
      : 'Could not send the message. The draft is still available.';
    render();
  }
});

function switchMode(nextMode) {
  usage.show(false);
  sessions.useMode(nextMode);
  persist();
  if (nextMode === 'codex') connect();
  else if (!sessions.assessment.chatModel) vscode.postMessage({ type: 'chatRestore' });
  renderConversation();
}


byId('show-usage').onclick = () => {
  if (openAdvice || openModeAdvice) closeAdvice(false);
  usage.show(!usage.visible);
};
for (const input of modeInputs) {
  input.onchange = () => { if (input.checked && input.value !== composer.mode) switchMode(input.value); };
}

draftField.addEventListener('input', () => {
  composer.edit(draftField.value);
  persist();
});
draftField.addEventListener('keydown', async event => {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
      composer.assessmentTrigger !== 'manual' || !checkOnEnter.checked ||
      !composer.draft.trim() || composer.images.length || pastedImages.reading) return;
  event.preventDefault();
  if (event.repeat || composer.pendingSubmission || modeChecks.checking || composer.assessmentState === 'checking' || chip.disabled) return;
  if (modeChecks.suggestion) {
    openDetails();
    return;
  }
  const revision = ++enterCheckRevision;
  const effortRevision = composer.effortRevision;
  const advice = composer.advice ?? await composer.checkDraft();
  if (revision !== enterCheckRevision || !advice || advice !== composer.advice) return;
  const applied = effortRevision === composer.effortRevision && composer.apply(advice);
  openDetails(applied);
  if (applied) announceSelection();
});
checkOnEnter.addEventListener('change', () => {
  enterCheckRevision++;
  savePreference('checkOnEnter', checkOnEnter.checked);
  if (openAdvice?.question) openDetails();
});
effortSelect.addEventListener('change', () => {
  sessions.selectEffort(effortSelect.value);
});
effortSelectionSelect.addEventListener('change', () => {
  savePreference('selection', effortSelectionSelect.value);
  render();
});
for (const input of triggerInputs) {
  input.addEventListener('change', () => {
    if (!input.checked) return;
    sessions.selectTrigger(input.value);
  });
}
chip.addEventListener('click', () => {
  if (openAdvice || openModeAdvice) closeAdvice(false);
  else if (composer.advice || modeChecks.suggestion) openDetails();
  else if (!chip.hidden && !modeChecks.checking) void composer.checkDraft();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (usage.visible) {
    event.preventDefault();
    usage.show(false);
    byId('show-usage').focus();
  } else if (openAdvice || openModeAdvice) {
    event.preventDefault();
    event.stopPropagation();
    closeAdvice(document.activeElement !== draftField);
  }
});
function announceSelection() {
  status.textContent = [composer.draftModel?.name, selectedEffortLabel(composer.effort) + ' selected.'].filter(Boolean).join(' · ');
}
apply.addEventListener('click', () => {
  if (composer.apply(openAdvice)) {
    closeAdvice(true);
    announceSelection();
  }
});
applyLength.addEventListener('click', () => {
  if (composer.applyResponseLength(openAdvice)) {
    closeAdvice(true);
    status.textContent = responseLengthLabels[composer.draftResponseLength] + ' response length selected for this draft.';
  }
});
function checkSwitchedDraft() {
  if (!pendingSwitchCheck) return;
  if (pendingSwitchCheck.mode !== composer.mode || pendingSwitchCheck.draft !== composer.draft ||
      composer.pendingSubmission || composer.images.length || pastedImages.reading || handover.pending ||
      composer.assessmentTrigger !== 'manual') {
    pendingSwitchCheck = undefined;
    return;
  }
  const work = composer.mode === 'codex';
  if (!composer.baseModel.id || (work ? sessions.codex.loading || sessions.changingCodexModel : sessions.changingChatModel)) return;
  pendingSwitchCheck = undefined;
  void composer.checkDraft();
}

/** @param {boolean} check */
function applyModeSuggestion(check) {
  if (!openModeAdvice || openModeAdvice !== modeChecks.suggestion || composer.pendingSubmission || handover.pending) return;
  const nextMode = openModeAdvice.mode;
  modeChecks.accept(composer.draft, nextMode);
  closeAdvice(false);
  switchMode(nextMode);
  draftField.focus();
  if (check) {
    pendingSwitchCheck = {mode:nextMode, draft:composer.draft};
    checkSwitchedDraft();
  }
}
applyMode.addEventListener('click', () => applyModeSuggestion(false));
switchAndCheck.addEventListener('click', () => applyModeSuggestion(true));
checkEffort.addEventListener('click', () => {
  if (!openModeAdvice || openModeAdvice !== modeChecks.suggestion || composer.pendingSubmission) return;
  modeChecks.keepMode();
  closeAdvice(true);
  void composer.checkDraft();
});
byId('unlink-correction').onclick = () => {
  composer.setCorrection(undefined);
};
document.addEventListener('linkCorrection', event => {
  if (drafts.linkCorrection(event.detail)) draftField.focus();
});
composerForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!usage.visible && !pastedImages.reading && drafts.send()) {
    enterCheckRevision++;
    render();
  }
});
newConversation.addEventListener('click', () => {
  handover.remove();
  pastedImages.clear();
  vscode.postMessage({ type: 'conversationNew' });
  draftField.value = '';
  sessions.useMode(composer.mode);
  composer.edit('');
  persist();
  renderConversation();
  draftField.focus();
  status.textContent = 'New conversation started.';
});
conversationHistory.addEventListener('click', () => vscode.postMessage({type:'conversationHistory'}));
retry.addEventListener('click', connect);
stop.addEventListener('click', () => vscode.postMessage({ type: composer.mode === 'codex' ? 'codexStop' : 'chatStop' }));
byId('local-provider').onclick = () => post({type:'chooseProvider', ollama:true});
byId('default-provider').onclick = () => post({type:'chooseProvider', ollama:false});
chatConnect.addEventListener('click', () => vscode.postMessage({
  type: sessions.assessment.connecting ? 'chatCancelConnect' : 'chatConnect',
}));
codexModelSelect.addEventListener('change', () => {
  sessions.selectModel('codex', codexModelSelect.value);
});
chatModelSelect.addEventListener('change', () => {
  sessions.selectModel('chat', chatModelSelect.value);
});
chooseOllama.addEventListener('click', () => vscode.postMessage({ type: 'chooseOllama' }));
chooseApple.addEventListener('click', () => vscode.postMessage({ type: 'chooseApple' }));
byId('choose-mode-checker').addEventListener('click', () => post({type:'chooseModeChecker'}));
assessmentToggle.addEventListener('click', () => {
  const { assessment } = sessions;
  const type = assessment.enabled || assessment.connecting ? 'assessmentDisable' : 'assessmentEnable';
  vscode.postMessage({ type });
});
for (const button of [assessmentUsage, byId('chat-usage')]) {
  button.addEventListener('click', () => vscode.postMessage({ type: 'assessmentUsage' }));
}
byId('compare-checkers').addEventListener('click', () => vscode.postMessage({type:'compareCheckers'}));
assessmentModelSelect.addEventListener('change', () => {
  composer.scheduleAssessment();
  vscode.postMessage({ type: 'assessmentModel', id: assessmentModelSelect.value });
});
vscode.postMessage({ type: 'composerSync' });
