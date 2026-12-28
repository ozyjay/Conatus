/** @typedef {{id:string, name:string, efforts:string[], defaultEffort:string, unavailableModel?:string}} Model */
/** @typedef {{status:string, reply:string, taskId?:string, workMode?:string, plan?:string}} Entry */
/** @typedef {import('codex-protocol/v2/ThreadGoal').ThreadGoal} ThreadGoal */
export const disconnectedModel = { id: '', efforts: [], defaultEffort: '' };

function effortKey(mode, model) {
  return mode === 'chat' ? 'chat' : 'codex.' + model.id;
}

function sharedHistoryChanged(active, previous, next) {
  return !!active.streamId && (active.streamId === previous.streamId || active.streamId === next.streamId) &&
    (previous.historyRevision !== next.historyRevision || previous.streamId !== next.streamId);
}

export function createSessionController({ composer, settings, post, render }) {
  const { preferences, savePreference, assessmentTriggers, checkSource } = settings;
  let chat = { entries: /** @type {Entry[]} */ ([]), historyRevision: 0, busy: false, stopping: false };
  let codex = { model: /** @type {Model | null} */ (null), entries: /** @type {Entry[]} */ ([]), historyRevision: 0, loading: true, busy: false, stopping: false, error: '',
    planAvailable:false, goalAvailable:false, goal: /** @type {ThreadGoal | null | undefined} */ (undefined),
    goalRunning:false, goalChanging:false };
  let assessment = { enabled: false, connecting: false, connectionStatus: '', modelId: '', chatModel: /** @type {Model | null} */ (null), account: '', error: '' };
  let changingChatModel = false;
  let changingCodexModel = false;

  const guideModels = state => ((state.ollama ? state.candidateModels : state.modelOptions) ?? [])
    .filter(model => model.efforts?.length);
  const workModels = state => state.candidateModels ?? [];

  function useMode(mode) {
    const model = (mode === 'chat' ? assessment.chatModel : codex.model) ?? disconnectedModel;
    composer.setContext(mode, model, preferences[effortKey(mode, model)] ?? model.defaultEffort,
      mode === 'chat' ? guideModels(assessment) : workModels(codex));
  }

  function selectEffort(effort) {
    if (composer.mode === 'codex' && !codex.model) return;
    composer.select(effort);
    if (!composer.draftModel) savePreference(effortKey(composer.mode, composer.baseModel), composer.preferredEffort);
  }

  function selectTrigger(trigger) {
    const source = checkSource(assessment);
    assessmentTriggers[source] = trigger;
    savePreference(source + 'Trigger', trigger);
    composer.configureAssessment(trigger);
  }

  function refreshPreferences() {
    composer.restorePreferredEffort(preferences[effortKey(composer.mode, composer.baseModel)] ?? composer.baseModel.defaultEffort);
    composer.configureAssessment(assessmentTriggers[checkSource(assessment)], assessment.enabled ? 1000 : 450);
  }

  function selectModel(mode, id) {
    if (mode === 'chat') changingChatModel = true;
    else changingCodexModel = true;
    if (composer.mode === mode) useMode(mode);
    post({ type: mode === 'chat' ? 'chatModel' : 'codexModel', id });
  }

  function chatModelSelected() {
    if (!changingChatModel) return;
    changingChatModel = false;
    if (composer.mode === 'chat') composer.scheduleAssessment();
    else render();
  }

  function updateAssessment(data) {
    const sourceChanged = data.enabled !== assessment.enabled || data.modelId !== assessment.modelId ||
      data.localProvider !== assessment.localProvider || data.ollama !== assessment.ollama;
    const modeCheckerChanged = data.modeChecker?.provider !== assessment.modeChecker?.provider ||
      data.modeChecker?.model !== assessment.modeChecker?.model;
    const modelChanged = JSON.stringify(data.chatModel) !== JSON.stringify(assessment.chatModel);
    const catalogueChanged = JSON.stringify(guideModels(data)) !== JSON.stringify(guideModels(assessment));
    // Keep picker identity stable across unrelated host updates.
    assessment = modelChanged ? data : { ...data, chatModel: assessment.chatModel };
    if (modelChanged && composer.mode === 'chat' && (changingChatModel || !composer.draftModel || data.ollama)) useMode('chat');
    else if (composer.mode === 'chat' && (modelChanged || catalogueChanged))
      composer.updateModels(guideModels(assessment), assessment.chatModel ?? disconnectedModel);
    if (sourceChanged) {
      composer.configureAssessment(assessmentTriggers[checkSource(assessment)], data.enabled ? 1000 : 450);
    } else if (modeCheckerChanged) composer.scheduleAssessment();
    else render();
  }

  function updateCodex(data) {
    const selectionChanged = changingCodexModel || codex.modelPreference !== data.modelPreference;
    changingCodexModel = false;
    const modelChanged = selectionChanged || JSON.stringify(codex.model) !== JSON.stringify(data.model);
    const catalogueChanged = JSON.stringify(workModels(data)) !== JSON.stringify(workModels(codex));
    const historyChanged = codex.historyRevision !== data.historyRevision;
    const sharedHistory = sharedHistoryChanged(chat, codex, data);
    const destinationChanged = !!codex.cwd && codex.cwd !== data.cwd ||
      codex.threadId !== data.threadId && !!codex.threadId && !composer.pendingSubmission ||
      codex.conversationRevision !== data.conversationRevision && !composer.pendingSubmission;
    codex = modelChanged ? data : { ...data, model: codex.model };
    if (composer.mode !== 'codex') {
      if (sharedHistory) composer.scheduleAssessment();
      else render();
      return;
    }
    if (selectionChanged || destinationChanged || (modelChanged && !composer.draftModel)) useMode('codex');
    else if (modelChanged || catalogueChanged) composer.updateModels(workModels(codex), codex.model ?? disconnectedModel);
    else if (historyChanged) composer.scheduleAssessment();
    else render();
  }

  function updateChat(data) {
    const historyChanged = chat.historyRevision !== data.historyRevision;
    const changed = historyChanged ||
      JSON.stringify(chat.access) !== JSON.stringify(data.access);
    const sharedHistory = sharedHistoryChanged(codex, chat, data);
    const correction = composer.correction;
    const unlinked = correction && (chat.conversationRevision !== data.conversationRevision ||
      !data.tasks?.some(task => task.id === correction.id));
    chat = data;
    const destinationChanged = chat.conversationRevision !== data.conversationRevision;
    if (composer.mode !== 'chat') {
      if (sharedHistory) composer.scheduleAssessment();
      else render();
      return;
    }
    if (destinationChanged && !composer.pendingSubmission) useMode('chat');
    else if (unlinked) composer.setCorrection(undefined);
    else if (changed) composer.scheduleAssessment();
    else render();
  }

  return {
    get chat() { return chat; },
    get codex() { return codex; },
    get assessment() { return assessment; },
    get changingChatModel() { return changingChatModel; },
    get changingCodexModel() { return changingCodexModel; },
    useMode, selectEffort, selectTrigger, refreshPreferences, selectModel, chatModelSelected, updateAssessment, updateCodex, updateChat,
  };
}
