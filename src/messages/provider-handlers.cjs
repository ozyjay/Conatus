const { chooseComparedChecker } = require('../assessment/checker-comparison.cjs');
const setupKey = 'effortCheck.comparisonOffered';
const assessmentModelKey = 'effortCheck.model';
const chatModelKey = 'chat.model';
const codexModelKey = 'codex.model';
const localKey = 'ollama.workspaceModel';
const localCheckerKey = 'effortCheck.localChecker';
const modeCheckerKey = 'modeCheck.localChecker';
const consentKey = 'chatgpt.privacy.v3';

function restoreLocalChecker(saved, apple, assessWithOllama) {
  if (saved?.provider === 'apple' && apple.supported)
    return {provider:'apple', model:apple.model, assess:apple.assess};
  if (saved?.provider === 'ollama' && typeof saved.model === 'string' && saved.model.trim()) {
    const model = saved.model;
    return {provider:'ollama', model, assess:(input, signal) => assessWithOllama(model,input,signal)};
  }
}

function restoreModeChecker(saved, apple, checkModeWithOllama) {
  if (saved?.provider === 'apple' && apple.supported) {
    return {provider:'apple', model:apple.model, suggest:apple.suggestMode};
  }
  if (saved?.provider === 'ollama' && typeof saved.model === 'string' && saved.model.trim()) {
    const model = saved.model;
    return {provider:'ollama', model, suggest:(input, signal) => checkModeWithOllama(model, input, signal)};
  }
}

function createProviderHandlers({
  providers, assessment, checks, sessions, conversation, handover, globalState, workspaceState,
  publish, publishAssessment, post, connectChatGPT, manageUsage, isCurrent, isSigningOut,
  window, progressLocation, apple, listLocalModels, localChatModel, assessWithOllama, checkModeWithOllama, qwenProfiles, workProfile,
}) {
  const { chat, codex: session } = sessions;
  const { cancelAssessment } = checks;
  let choosingModel = false;
  let comparison;
  async function localGuideModels(names) {
    const signal = AbortSignal.timeout(5000);
    const models = await Promise.all(names.map(tag => localChatModel(tag, signal).catch(() => undefined)));
    return models.filter(Boolean);
  }
  async function refreshLocalGuide() {
    const previous = providers.local;
    if (!previous || chat.active || choosingModel) return false;
    const models = await localGuideModels(await listLocalModels());
    if (!isCurrent() || providers.local !== previous || chat.active) return false;
    const current = models.find(model => model.tag === previous.tag);
    providers.localModels = models;
    if (current) providers.local = previous.automatic ? {...current, automatic:true} : current;
    cancelAssessment('Ollama catalogue refreshed');
    publishAssessment();
    return !!current;
  }
  function selectChecker(id) {
    if (typeof id === 'string' && assessment.selectAssessmentModel(id)) {
      cancelAssessment('checking model changed');
      void globalState.update(assessmentModelKey, id).then(undefined, () =>
        window.showWarningMessage('Could not save the Effort Check model.'));
    }
  }
  async function compareCheckers() {
    const catalogue = assessment.models;
    const preference = assessment.assessmentModelPreference;
    const current = () => isCurrent() && !isSigningOut() && !providers.local && !providers.checker &&
      assessment.assessmentEnabled && !assessment.connection && assessment.models === catalogue &&
      assessment.assessmentModelPreference === preference;
    if (comparison || !current() || catalogue.length < 2) return;
    const controller = new AbortController();
    comparison = controller;
    try {
      const id = await chooseComparedChecker(window, progressLocation, assessment, current, controller);
      if (current() && !controller.signal.aborted) selectChecker(id);
    } catch {
      if (current() && !controller.signal.aborted)
        void window.showWarningMessage('Model comparison stopped. Check your ChatGPT connection and usage.');
    } finally {
      comparison = undefined;
    }
  }
  async function enableChecks() {
    if (providers.checker || providers.local || isSigningOut()) return;
    await connectChatGPT(true);
    if (!isCurrent() || !assessment.assessmentEnabled || assessment.models.length < 2 ||
        globalState.get(setupKey) || globalState.get(assessmentModelKey) !== undefined) return;
    await globalState.update(setupKey, true);
    return compareCheckers();
  }
  async function firstRun() {
    if (providers.local) return refreshLocalGuide().catch(() => false);
    if (providers.checker || globalState.get(setupKey) ||
        globalState.get(assessmentModelKey) !== undefined || globalState.get(consentKey)) return;
    const choice = await window.showInformationMessage(
      'Compare ChatGPT models for Effort Check? Conatus can run built-in examples using your ChatGPT plan.',
      'Set up Effort Check', 'Keep local checks');
    if (!isCurrent() || assessment.assessmentEnabled || providers.checker || providers.local) return;
    if (choice === 'Set up Effort Check') return enableChecks();
    await globalState.update(setupKey, true);
  }
  function saveLocalChecker(checker) {
    return globalState.update(localCheckerKey,checker).then(undefined,
      () => window.showWarningMessage('Could not save the Effort Check provider.'));
  }
  async function chooseLocalModel(provider) {
    if (choosingModel || assessment.assessmentEnabled || assessment.connection) return;
    choosingModel = true;
    try {
      if (provider === 'apple') {
        const status = await apple.availability();
        if (!isCurrent() || assessment.assessmentEnabled || assessment.connection) return;
        if (status !== 'available') {
          const reason = status === 'disabled' ? 'Turn on Apple Intelligence in System Settings and try again.'
            : status === 'downloading' ? 'Apple Intelligence is preparing the model. Try again when it is ready.'
              : 'Apple Foundation Models is unavailable on this Mac.';
          void window.showWarningMessage(reason);
          return;
        }
        cancelAssessment('Apple model selected');
        providers.checker = { provider, model: apple.model, assess: apple.assess };
        publishAssessment();
        await saveLocalChecker({provider});
        return;
      }
      const names = await listLocalModels();
      if (!names.length) {
        void window.showInformationMessage('Install a local chat model in Ollama, then choose it again.');
        return;
      }
      const name = await window.showQuickPick(names, {
        title: 'Effort Check · Ollama',
        placeHolder: 'Choose an installed model for local draft checks',
      });
      if (!name || name === providers.checker?.model || !isCurrent() || assessment.assessmentEnabled || assessment.connection) return;
      cancelAssessment('Ollama model changed');
      providers.checker = { provider, model: name, assess: (input, signal) => assessWithOllama(name, input, signal) };
      publishAssessment();
      await saveLocalChecker({provider,model:name});
    } catch {
      void window.showWarningMessage('Could not list local models. Start Ollama on 127.0.0.1:11434 and try again.');
    } finally {
      choosingModel = false;
    }
  }
  async function chooseModeChecker() {
    if (choosingModel) return;
    choosingModel = true;
    try {
      const choices = [
        ...(apple.supported ? [{label:apple.model, provider:'apple'}] : []),
        {label:'Ollama', provider:'ollama'},
        {label:'Off', provider:'off'},
      ];
      const choice = await window.showQuickPick(choices, {title:'Automatic mode detection'});
      if (!choice || !isCurrent()) return;
      let saved;
      if (choice.provider === 'apple') {
        if (await apple.availability() !== 'available') {
          void window.showWarningMessage('Apple Foundation Models is unavailable. Check Apple Intelligence in System Settings.');
          return;
        }
        saved = {provider:'apple'};
      } else if (choice.provider === 'ollama') {
        const names = await listLocalModels();
        if (!names.length) {
          void window.showInformationMessage('Install a local chat model in Ollama, then choose it again.');
          return;
        }
        const model = await window.showQuickPick(names, {title:'Automatic mode detection · Ollama'});
        if (!model) return;
        saved = {provider:'ollama', model};
      }
      if (!isCurrent()) return;
      await globalState.update(modeCheckerKey, saved);
      providers.modeChecker = restoreModeChecker(saved, apple, checkModeWithOllama);
      publishAssessment();
    } catch {
      void window.showWarningMessage('Could not configure automatic mode detection. Check the local model and try again.');
    } finally {
      choosingModel = false;
    }
  }
  async function chooseProvider(useOllama) {
    if (choosingModel || chat.active || session.active || session.loading || session.loginComplete || assessment.connection) return;
    choosingModel = true;
    try {
      let next;
      let localModels = [];
      if (useOllama) {
        localModels = await localGuideModels(await listLocalModels());
        const names = localModels.map(model => model.tag);
        if (!names.length) throw Error('No installed models.');
        const automatic = 'Automatic · Qwen4 profiles';
        const choices = Object.values(qwenProfiles).every(tag => names.includes(tag)) ? [automatic, ...names] : names;
        const choice = await window.showQuickPick(choices, {title:'Ollama · Guide and Work', placeHolder:'Choose automatic profiles or a fixed local model'});
        if (!choice) return;
        const tag = choice === automatic ? qwenProfiles.guide : choice;
        const model = await localChatModel(tag, AbortSignal.timeout(5000));
        localModels = localModels.map(item => item.tag === tag ? model : item);
        next = choice === automatic ? {...model, automatic:true} : model;
      }
      if (!isCurrent() || chat.active || session.active || session.loading || session.loginComplete || assessment.connection) return;
      const switching = !!providers.local !== !!next;
      cancelAssessment('provider changed');
      assessment.disable();
      session.server?.close?.();
      providers.local = next;
      providers.localModels = localModels;
      session.ollama = workProfile(next);
      session.threadLoaded = false;
      chat.resetAccess('provider changed');
      session.error = '';
      if (switching) conversation.open();
      else {
        chat.onChange();
        handover.changed();
      }
      publishAssessment();
      publish();
      if (!next && globalState.get(consentKey)) void assessment.connect(false);
      void session.connect();
      await workspaceState.update(localKey, next);
    } catch {
      void window.showWarningMessage('Could not set the provider. Check Ollama on 127.0.0.1:11434 and the installed model.');
    } finally {
      choosingModel = false;
    }
  }

  let started = false;
  return {
    chooseProvider(message) {
      if (typeof message.ollama === 'boolean') return chooseProvider(message.ollama);
    },
    chooseOllama: () => chooseLocalModel('ollama'),
    chooseApple: () => chooseLocalModel('apple'),
    chooseModeChecker,
    modeCheckRequest: message => checks.checkMode(message),
    chatRestore() {
      if (!providers.local && !isSigningOut() && globalState.get(consentKey)) return assessment.connect(false);
    },
    chatConnect: () => connectChatGPT(),
    chatCancelConnect: () => assessment.cancelConnection(),
    codexModel({ id }) {
      if (!providers.local && typeof id === 'string' && session.selectModel(id)) {
        void globalState.update(codexModelKey, id);
      } else publish();
    },
    chatModel({ id }) {
      if (!providers.local && typeof id === 'string' && !chat.active && assessment.selectChatModel(id)) {
        cancelAssessment('reply model changed');
        void globalState.update(chatModelKey, id);
      } else publishAssessment();
      post({ type: 'chatModelSelected' });
    },
    assessmentSync() {
      publishAssessment();
      if (started) return;
      started = true;
      return firstRun();
    },
    async refreshModels({mode}) {
      if (mode !== 'chat' && mode !== 'codex') return;
      let ok = false;
      try {
        if (providers.local && mode === 'chat') ok = await refreshLocalGuide();
        else if (!providers.local && !isSigningOut()) {
          if (mode === 'codex') ok = await session.refreshModelList();
          else if (globalState.get(consentKey) && assessment.chatModel && !chat.active && !assessment.connection) {
            ok = await assessment.refreshModelList();
          }
        }
      } catch {
        ok = false;
      } finally {
        if (isCurrent()) post({type:'modelsRefreshed', mode, ok});
      }
    },
    assessmentEnable: enableChecks,
    assessmentDisable() {
      comparison?.abort();
      cancelAssessment('assessment disabled');
      if (providers.checker) {
        providers.checker = undefined;
        publishAssessment();
        return saveLocalChecker(undefined);
      }
      if (assessment.connection) assessment.cancelConnection();
      assessment.disable();
    },
    assessmentModel({ id }) {
      comparison?.abort();
      selectChecker(id);
    },
    compareCheckers,
    assessmentRequest(message) {
      if (!providers.local || providers.checker) return checks.assess(message);
    },
    assessmentCancel: message => checks.cancelRequest(message),
    assessmentLocal: message => checks.recordLocal(message),
    assessmentUsage: () => manageUsage(),
  };
}

module.exports = { createProviderHandlers, restoreLocalChecker, restoreModeChecker, assessmentModelKey, chatModelKey, codexModelKey, localKey, localCheckerKey, modeCheckerKey, consentKey };
