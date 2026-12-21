import { byId } from './sidebar.mjs';
import { liveRates } from './usage/live-rates.mjs';
import { usagePanel } from './usage/usage.mjs';
import { createResearch } from './workflow/research.mjs';
import { HandoverView } from './handover/handover.mjs';
import { AssessmentController } from './assessment/assessment-controller.mjs';
import { effortLabels } from './assessment/assessment.mjs';
import { createDraftController } from './composer/draft-controller.mjs';
import { createSessionController, disconnectedModel } from './composer/session-controller.mjs';
import { Composer } from './composer/composer.mjs';
import { renderMilestone } from './conversation/reply-markdown.mjs';
import { createConversation } from './conversation/conversation.mjs';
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
  'invalid-response': 'ChatGPT returned an unreadable check. You can check again.',
  unavailable: 'ChatGPT could not assess the draft. You can check again or send with your current effort.',
};
const saved = /** @type {{mode?:string, split?:boolean, draft?:string, conversations?:{chat?:object[]}, briefSettings?:{provider?:string}}} */ (vscode.getState()) ?? {};
const mode = saved.mode === 'codex' ? 'codex' : 'chat';
let split = saved.split === true;
const post = message => vscode.postMessage(message);
const profile = createPreferences(saved, post);
const { preferences, assessmentTriggers, savePreference, restorePreferences } = profile;
let legacyChatEntries = saved.conversations?.chat ?? [];
let nextRequestId = 0;
const checks = new AssessmentController(message => vscode.postMessage(message), () => ++nextRequestId);

const composerForm = byId('composer');
const draftField = byId('draft');
const effortSelect = byId('effort');
const effortSelectionSelect = byId('effort-selection');
const chip = byId('effort-check');
const details = byId('effort-details');
const summary = byId('effort-summary');
const question = byId('effort-question');
const clarifyNext = byId('effort-clarify-next');
const apply = byId('apply-effort');
const send = byId('send');
const stop = byId('stop');
const status = byId('status');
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
responseLength.addEventListener('change', () => savePreference('responseLength', responseLength.value));
openSettings.addEventListener('click', () => {
  if (openAdvice) closeAdvice(false);
  settings.showModal();
});
closeSettings.addEventListener('click', () => settings.close());
settings.addEventListener('close', () => {
  byId('usage').open = false;
  settingsOpener.focus();
  settingsOpener = openSettings;
});
const chatModelSelect = byId('chat-model');
const assessmentSource = byId('assessment-source');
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
  invalidate: () => { composer.scheduleAssessment(); renderConversation(); },
});

const research = createResearch(message => vscode.postMessage(message), () => ++nextRequestId,
  handover, preferences, () => sessions.assessment);
const composer = new Composer({
  mode,
  model: disconnectedModel,
  assess: (context, signal) => drafts.assess(context, signal),
  onChange: render,
  trigger: assessmentTriggers.local,
});
const sessions = createSessionController({
  composer, settings: profile, post, invalidateResearch: (mode, state) => research.invalidate(mode, state), render,
});
const drafts = createDraftController({
  composer, sessions, checks, handover, post, nextRequestId: () => ++nextRequestId,
});
const timeline = createConversation({composer, handover, research, draftField, persist,
  isPending:() => !!composer.pendingSubmission, post:message => vscode.postMessage(message)});
function renderConversation() {
  byId('split').setAttribute('aria-pressed', String(split));
  const { chat, codex } = sessions;
  timeline.renderConversation({chat, codex, legacyChatEntries, split});
}

draftField.value = typeof saved.draft === 'string' ? saved.draft : '';
composer.edit(draftField.value);
renderConversation();

function render() {
  const { chat, codex, assessment, changingChatModel, changingCodexModel } = sessions;
  const { pendingSubmission, correction } = composer;
  handover.render(composer.mode, chat.busy || codex.busy, !!pendingSubmission);
  const isCodex = composer.mode === 'codex';
  const bring = byId('bring');
  bring.hidden = !(isCodex ? chat : codex).entries.some(e => e.status === 'completed' && e.reply?.trim());
  bring.textContent = 'Bring context from ' + (isCodex ? 'Guide' : 'Work');
  bring.disabled = !!(chat.busy || codex.busy || pendingSubmission || handover.pending);
  const finish = byId('finish-guided');
  const taskId = isCodex && codex.entries?.findLast(entry => entry.taskId)?.taskId;
  const task = taskId && chat.tasks?.find(record => record.id === taskId && record.state === 'completed');
  finish.hidden = !task || codex.busy;
  finish.disabled = chat.busy || !!pendingSubmission || !!handover.pending;
  finish.onclick = () => vscode.postMessage({type:'task', action:'finish', id:taskId});
  const session = isCodex ? codex : chat;
  const model = isCodex ? codex.model : assessment.chatModel;
  byId('guide-live').hidden = !chat.busy;
  byId('work-live').hidden = !codex.busy;
  renderRoute({modeInputs, correction, composer, chat, codex});
  usage.activity(chat.busy, codex.busy);
  const planContext = byId('plan-context');
  const step = drafts.milestone;
  planContext.hidden = !step;
  if (step) renderMilestone(planContext, 'Included in Effort Check and Send · ', step);
  else planContext.textContent = '';
  byId('plan-draft').disabled = !!draftField.value;
  byId('plan-draft').title = draftField.value ? 'Clear the current draft first' : 'Copy this milestone into your draft';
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
  draftField.placeholder = isCodex ? 'Give Cona a workspace task…' : 'Ask Cona…';
  send.disabled = !drafts.canSend();
  send.hidden = session.busy;
  const local = assessment.ollama;
  const destination = isCodex ? 'Codex' : local ? 'Ollama' : 'ChatGPT';
  const sendLabel = 'Send to ' + destination;
  send.title = [sendLabel, composer.draftModel?.name, (effortLabels[composer.effort] ?? 'Default') + ' effort'].filter(Boolean).join(' · ');
  send.setAttribute('aria-label', sendLabel);
  stop.hidden = !send.hidden;
  stop.disabled = session.stopping;
  const stopLabel = 'Stop ' + destination;
  stop.title = stopLabel;
  stop.setAttribute('aria-label', stopLabel);
  newConversation.disabled = session.busy || !!pendingSubmission;
  conversationHistory.disabled = newConversation.disabled;
  continueReply.hidden = isCodex || session.busy || !Number.isSafeInteger(chat.continuationId);
  continueReply.disabled = !model || !!pendingSubmission || changingChatModel;
  continueReply.title = model
    ? 'Continue this reply with ' + model.name + ' · ' + (effortLabels[composer.draftModel ? composer.preferredEffort : composer.effort] ?? 'Default') + ' effort'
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
  pick.disabled = reset.disabled = !!(chat.busy || codex.busy || codex.loading || assessment.connecting || pendingSubmission);
  pick.textContent = local ? 'Change Ollama model' : 'Use Ollama';
  byId('provider-name').textContent = local
    ? 'Ollama · ' + local + '. Local inference. Codex tools and commands can still use the network.'
    : 'ChatGPT and configured Codex';
  byId('chat-model-field').hidden = !!local;
  byId('chat-plan').hidden = !!local;
  codexModelSelect.disabled = codex.busy || changingCodexModel || !!pendingSubmission;
  codexModelSelect.value = isCodex && composer.draftModel && codex.modelOptions?.some(option => option.id === composer.model.id)
    ? composer.model.id ?? '' : codex.modelPreference ?? '';
  chatModelSelect.value = !isCodex && composer.draftModel && assessment.modelOptions?.some(option => option.id === composer.model.id)
    ? composer.model.id ?? '' : assessment.chatModel?.id ?? '';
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
  research.render(chat, codex, !isCodex && !!assessment.chatModel, composer.mode);
  chatStatus.dataset.state = assessment.error ? 'error' : assessment.chatModel ? 'ready' : 'loading';
  const chatLabel = local ? 'Ollama · ' + local : assessment.error || (assessment.chatModel ? 'Using ChatGPT plan'
    : assessment.connectionStatus || 'Connect your ChatGPT account to send messages.');
  if (chatNotice.textContent !== chatLabel) chatNotice.textContent = chatLabel;
  chatConnect.hidden = !!assessment.chatModel;
  byId('chat-usage').hidden = !!local || !assessment.chatModel;
  chatNotice.hidden = !!assessment.chatModel && !assessment.error;
  replySettings.hidden = isCodex || !assessment.chatModel;
  responseLength.disabled = chat.busy || !!pendingSubmission;
  chatModelSelect.disabled = chat.busy || changingChatModel || !!pendingSubmission;
  chatConnect.textContent = assessment.connecting ? 'Cancel connection' : 'Continue with ChatGPT';
  renderAssessmentSource();
  renderAdvice();
}

function renderAssessmentSource() {
  const { assessment } = sessions;
  const { enabled, connecting, connectionStatus, model, account, error } = assessment;
  const { localProvider } = assessment;
  const source = localProvider === 'ollama' ? 'Ollama · ' + model
    : enabled ? model || 'ChatGPT' : connecting ? 'Connecting…' : 'Local';
  const label = 'Effort Check · ' + source;
  if (assessmentSource.textContent !== label) assessmentSource.textContent = label;
  const button = enabled ? 'Reset' : connecting ? 'Cancel connection' : 'Continue with ChatGPT';
  if (assessmentToggle.textContent !== button) assessmentToggle.textContent = button;
  assessmentToggle.hidden = !!assessment.ollama && !enabled;
  chooseOllama.hidden = !!connecting || (enabled && localProvider !== 'ollama');
  chooseApple.hidden = !assessment.appleSupported || !!connecting || enabled;
  assessmentUsage.hidden = !enabled || !!localProvider;
  assessmentModelField.hidden = !enabled || !!localProvider;
  byId('assessment-disclosure').hidden = !!localProvider || !!assessment.ollama;
  for (const input of triggerInputs) input.checked = input.value === composer.assessmentTrigger;
  const notice = (!localProvider && (error || connectionStatus)) || (composer.assessmentState === 'noAdvice' && assessmentMessages[checks.error]) ||
    (localProvider && 'Checks use the draft, attached context and up to four recent turns on this device.') ||
    (enabled ? ['Using ChatGPT plan', account].filter(Boolean).join(' · ') : '');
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
    mode: composer.mode, split,
    draft: composer.draft,
    briefSettings: handover.preferences,
    conversations: { chat: legacyChatEntries },
  });
}

function renderAdvice() {
  const { advice } = composer;
  const manual = composer.assessmentTrigger === 'manual' && !!composer.draft.trim();
  const checking = composer.assessmentState === 'checking';
  const checked = composer.assessmentState === 'noAdvice';
  const failure = checked ? assessmentMessages[checks.error] : '';
  const unratedLocal = checked && manual && !sessions.assessment.enabled && !checks.error;
  const chipHadFocus = document.activeElement === chip;
  chip.hidden = unratedLocal || (checked && checks.error === 'too-long') || (!advice && !manual && !failure && !checking);
  chip.disabled = composer.mode === 'chat' ? sessions.changingChatModel : sessions.changingCodexModel;
  if (openAdvice && openAdvice !== advice) closeAdvice(false);
  let text = 'Check draft';
  let announcement = '';
  if (advice) {
    const label = effortLabels[advice.effort];
    const modelChange = composer.recommendedModel(advice)?.id !== composer.model.id;
    text = advice.question ? 'Clarify goal' : !modelChange && advice.effort === composer.effort ? label + ' fits' : 'Suggest ' + label;
    announcement = text + '.';
  } else if (checking) {
    text = 'Checking…';
    announcement = 'Checking draft.';
  } else if (unratedLocal) {
    announcement = 'Local rules found no suggestion. Edit the draft or send with the current effort.';
  } else if (checked && (manual || failure)) {
    text = 'Check again';
    announcement = failure || 'No effort suggestion for this draft.';
  }
  if (chip.textContent !== text) chip.textContent = text;
  chip.title = checked && !checks.error ? 'No effort suggestion for this draft' : text;
  if (checking) chip.setAttribute('aria-disabled', 'true');
  else chip.removeAttribute('aria-disabled');
  if (advice) {
    chip.setAttribute('aria-controls', 'effort-details');
    chip.setAttribute('aria-expanded', String(!!openAdvice));
  } else {
    chip.removeAttribute('aria-controls');
    chip.removeAttribute('aria-expanded');
  }
  if (openAdvice) {
    apply.hidden = !openAdvice.effort ||
      (openAdvice.effort === composer.effort && composer.recommendedModel(openAdvice)?.id === composer.model.id);
    apply.disabled = chip.disabled;
  }
  if (chip.hidden && chipHadFocus) draftField.focus();
  checkStatus.classList.toggle('visually-hidden', !failure && !unratedLocal);
  const statusText = manual || failure || checking ? announcement : '';
  if (checkStatus.textContent !== statusText) checkStatus.textContent = statusText;
}

function openDetails() {
  openAdvice = composer.advice;
  if (!openAdvice) return;
  const model = composer.recommendedModel(openAdvice);
  const recommendation = [model?.id !== composer.model.id && model?.name, effortLabels[openAdvice.effort]].filter(Boolean).join(' · ');
  byId('effort-title').textContent = openAdvice.effort
    ? 'Cona suggests ' + recommendation : 'Cona has a question';
  summary.replaceChildren();
  effortModelUsed.textContent = sessions.assessment.enabled ? checkedModelLabel()
    : checks.result?.contextSource ? 'Checked using local rules and the attached brief' : 'Checked using local rules';
  effortModelUsed.hidden = !effortModelUsed.textContent;
  question.hidden = !openAdvice.question;
  question.textContent = openAdvice.question ?? '';
  clarifyNext.hidden = !openAdvice.question;
  clarifyNext.textContent = composer.assessmentTrigger === 'manual'
    ? 'Edit your draft, then select Check draft again.'
    : 'Edit your draft to check it again.';
  if (openAdvice.effort) {
    for (const [name, value] of [
      ['Current effort', effortLabels[composer.effort] ?? 'Default'],
      ['Purpose', openAdvice.purpose],
      ['Suggested action', openAdvice.interaction],
      ['Work', openAdvice.work],
      ['Why ' + effortLabels[openAdvice.effort], openAdvice.factors?.join(' • ') || openAdvice.reason],
    ]) {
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
  if (data?.type === 'workflowState') drafts.updateWorkflow(data);
  if (data && research.receive(data, composer.assessmentTrigger)) return;
  if (data?.type === 'composerPreferences') {
    for (const select of appearance) {
      select.value = data.preferences[select.id] ?? select.options[0].value;
      if (!select.value) select.selectedIndex = 0;
      document.documentElement.dataset[select.id] = select.value;
    }
    restorePreferences(data.preferences, responseLength, composer);
    setLiveUsage(data.preferences.liveUsage);
    handover.request('sync');
    vscode.postMessage({ type: 'assessmentSync' });
    vscode.postMessage({ type: 'codexSync' });
    vscode.postMessage({ type: 'chatSync' });
    if (split || composer.mode === 'codex') connect();
    if (split || composer.mode === 'chat') vscode.postMessage({ type: 'chatRestore' });
  } else if (data?.type === 'clearLegacyHistory') {
    legacyChatEntries = [];
    persist();
    renderConversation();
  } else if (data?.type?.startsWith('handover')) {
    handover.receive(data);
    render();
    if (data.type === 'handoverAttached') renderConversation();
  } else if (data?.type === 'assessmentState') {
    const { assessment } = sessions;
    if (data.automaticModel !== assessment.automaticModel ||
        JSON.stringify(data.modelOptions) !== JSON.stringify(assessment.modelOptions)) {
      const options = data.modelOptions ?? [];
      assessmentModelSelect.replaceChildren(
        new Option(data.automaticModel ? 'Automatic (' + data.automaticModel + ')' : 'Automatic', ''),
        ...options.map(({ id, name }) => new Option(name, id)),
      );
      chatModelSelect.replaceChildren(...options.map(({ id, name }) => new Option(name, id)));
    }
    assessmentModelSelect.value = data.modelPreference ?? '';
    chatModelSelect.value = data.chatModel?.id ?? '';
    handover.setAccount(data);
    sessions.updateAssessment(data);
  } else if (data?.type === 'chatModelSelected') {
    sessions.chatModelSelected();
  } else if (data?.type === 'assessmentResult') {
    if (checks.receive(data) && data.error === 'usage') /** @type {HTMLDetailsElement} */ (assessmentSource.closest('details')).open = true;
  } else if (data?.type === 'codexState') {
    updateCodexPicker(data);
    rates.observe('Work', data);
    sessions.updateCodex(data);
    renderConversation();
  } else if (data?.type === 'chatState') {
    rates.observe('Guide', data);
    sessions.updateChat(data);
    if (composer.mode === 'chat' || split) renderConversation();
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
  research.invalidate();
  sessions.useMode(nextMode);
  persist();
  if (nextMode === 'codex') connect();
  else if (!sessions.assessment.chatModel) vscode.postMessage({ type: 'chatRestore' });
  renderConversation();
}

byId('split').onclick = () => {
  split = !split;
  if (split && composer.mode === 'chat' && !sessions.codex.model) connect();
  if (split && composer.mode === 'codex' && !sessions.assessment.chatModel) vscode.postMessage({type:'chatRestore'});
  renderConversation();
  persist();
};
byId('switch-pane').onclick = () => switchMode(composer.mode === 'chat' ? 'codex' : 'chat');

byId('show-usage').onclick = () => {
  if (openAdvice) closeAdvice(false);
  usage.show(!usage.visible);
};
byId('bring').onclick = () => handover.request('bring');
for (const input of modeInputs) {
  input.onclick = () => usage.show(false);
  input.onchange = () => { if (input.checked && input.value !== composer.mode) switchMode(input.value); };
}

draftField.addEventListener('input', () => {
  composer.edit(draftField.value);
  persist();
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
  if (openAdvice) closeAdvice(false);
  else if (composer.advice) openDetails();
  else if (!chip.hidden) void composer.checkDraft();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (usage.visible) {
    event.preventDefault();
    usage.show(false);
    byId('show-usage').focus();
  } else if (openAdvice) {
    event.preventDefault();
    event.stopPropagation();
    closeAdvice(true);
  }
});
apply.addEventListener('click', () => {
  if (composer.apply(openAdvice)) {
    closeAdvice(true);
    status.textContent = [composer.draftModel?.name, effortLabels[composer.effort] + ' effort selected.'].filter(Boolean).join(' · ');
  }
});
byId('unlink-correction').onclick = () => {
  composer.setCorrection(undefined);
};
document.addEventListener('linkCorrection', event => {
  if (drafts.linkCorrection(event.detail)) draftField.focus();
});
composerForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!usage.visible && drafts.send()) render();
});
newConversation.addEventListener('click', () => {
  handover.remove();
  if (composer.mode === 'codex') vscode.postMessage({ type: 'codexNew' });
  else {
    legacyChatEntries = [];
    vscode.postMessage({ type: 'chatNew' });
  }
  draftField.value = '';
  sessions.useMode(composer.mode);
  composer.edit('');
  persist();
  renderConversation();
  draftField.focus();
  status.textContent = 'New conversation started.';
});
conversationHistory.addEventListener('click', () => vscode.postMessage({
  type: 'conversationHistory', mode: composer.mode,
}));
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
assessmentToggle.addEventListener('click', () => {
  const { assessment } = sessions;
  const type = assessment.enabled || assessment.connecting ? 'assessmentDisable' : 'assessmentEnable';
  vscode.postMessage({ type });
});
for (const button of [assessmentUsage, byId('chat-usage')]) {
  button.addEventListener('click', () => vscode.postMessage({ type: 'assessmentUsage' }));
}
assessmentModelSelect.addEventListener('change', () => {
  composer.scheduleAssessment();
  vscode.postMessage({ type: 'assessmentModel', id: assessmentModelSelect.value });
});
vscode.postMessage({ type: 'composerSync' });
