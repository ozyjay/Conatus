const { ChatGptAuth, sessionKey, hostKey } = require('../providers/chatgpt-auth.cjs');
const { ChatGptConnection } = require('../providers/chatgpt-assessment.cjs');
const { localChatModel, replyLocal } = require('../providers/ollama-chat.cjs');
const { localInfo, assessWithOllama } = require('../providers/ollama-assessment.cjs');
const { qwenProfiles } = require('../providers/local-routing.cjs');
const { workflowChecker } = require('../providers/workflow-checker.cjs');
const apple = require('../providers/apple-assessment.cjs');
const { openStorage, prepareState } = require('./storage.cjs');
const { openExternal } = require('./terminal.cjs');

async function selectLocalChecker(config, signal) {
  if (config.checker === 'apple') {
    if (await apple.availability() !== 'available') throw Error('Apple Foundation Models are unavailable.');
    signal.throwIfAborted();
    return workflowChecker({provider:'apple',model:apple.model,assess:apple.assess},undefined);
  }
  if (config.checker === 'ollama') {
    const model = config.checkerModel;
    await localInfo(model,AbortSignal.any([signal,AbortSignal.timeout(5000)]));
    return workflowChecker({provider:'ollama',model,assess:(input,stop) => assessWithOllama(model,input,stop)},undefined);
  }
}

function guideProvider(config, stateDirectory) {
  let localChecker;
  if (config.ollama) {
    let local;
    const automatic = config.ollama === 'auto';
    const connection = {
      get local() { return local; },
      get chatModel() { return local; },
      reply(model, history, effort, signal, delta, research, onUsage, review) {
        return replyLocal(model, history, effort, signal, delta, research, config.responseLength, onUsage, review);
      },
    };
    return {
      connection,
      checker: () => localChecker,
      async connect(signal) {
        local = {...await localChatModel(automatic ? qwenProfiles.guide : config.ollama,signal),automatic};
        if (!local.tools && !automatic) throw Error('Choose an Ollama model with tools for Work.');
        localChecker = await selectLocalChecker(config,signal);
      },
      close() {},
    };
  }

  // Persist only registration identifiers. Credentials stay in this process.
  prepareState(stateDirectory);
  const registration = openStorage(stateDirectory);
  let current;
  const secrets = {
    async get(key) { return key === sessionKey ? current ?? registration.get(key) : registration.get(key); },
    async store(key, value) {
      if (key === hostKey) return registration.update(key, value);
      if (key !== sessionKey) throw Error('Unsupported ChatGPT credential field.');
      const { clientId, subject } = JSON.parse(value);
      await registration.update(key, JSON.stringify({ clientId, subject }));
      current = value;
    },
    onDidChange() { return { dispose() {} }; },
  };
  const auth = new ChatGptAuth({ secrets, storagePath: stateDirectory, async openExternal(value) {
    const url = new URL(value);
    if (url.origin !== 'https://auth.openai.com') return false;
    return openExternal(url.href);
  } });
  const connection = new ChatGptConnection(auth, () => {}, {chatModelPreference:config.guideModel,
    assessmentModelPreference:config.checker === 'chatgpt' ? config.checkerModel : undefined,responseLength:config.responseLength});
  return {
    connection,
    checker: () => localChecker ?? workflowChecker(undefined,connection),
    async connect(signal) {
      const abort = () => connection.disconnect();
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      try {
        if (config.checker === 'chatgpt') await connection.enable();
        else await connection.connect();
        signal.throwIfAborted();
        if (!connection.chatModel) throw Error(connection.error || 'Connect to ChatGPT to use Guide.');
        if (config.guideModel && config.guideModel !== connection.chatModel.id)
          throw Error('The requested Guide model is not in the ChatGPT catalogue.');
        if (config.checker === 'chatgpt' && (!connection.assessmentEnabled ||
            (config.checkerModel && config.checkerModel !== connection.model?.id)))
          throw Error('The requested ChatGPT Effort Check model is unavailable.');
        localChecker = await selectLocalChecker(config,signal);
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
    close() { connection.disconnect(); current = undefined; },
  };
}

module.exports = { guideProvider };
