const { assessmentInstructions, parseAdvice } = require('./model-assessment.cjs');
const modeCheck = require('./mode-check.cjs');

async function request(path, signal, body) {
  const response = await fetch('http://127.0.0.1:11434/api/' + path, {
    signal,
    redirect: 'error',
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) throw Object.assign(new Error('Ollama request failed.'), {status:response.status});
  return response.json();
}

function isLocal(model) {
  return !model.remote_host && !model.remote_model && !model.details?.remote_host &&
    !model.details?.remote_model && !/^FROM\s+.*:cloud\b|^REMOTE\s/im.test(model.modelfile ?? '');
}

async function listLocalModels() {
  const { models } = await request('tags', AbortSignal.timeout(5000));
  return models.filter(model => isLocal(model) && model.size > 0 &&
    typeof model.name === 'string' && !/[:-]cloud$/i.test(model.name) &&
    (!model.capabilities || model.capabilities.includes('completion'))).map(model => model.name);
}

const format = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['recommend', 'clarify', 'none', 'length'] },
    interaction: { type:'string', enum:['discuss','inspect','execute'] },
    factors: { type:'array', maxItems:3, items:{type:'string'} },
    purpose: { type: 'string' },
    work: { type: 'string' },
    effort: { type: 'string' },
    modelId: { type: 'string' },
    reason: { type: 'string' },
    question: { type: 'string' },
    responseLength: { type: 'string', enum: ['', 'concise', 'balanced', 'detailed'] },
  },
  required: ['interaction','factors','kind', 'purpose', 'work', 'effort', 'modelId', 'reason', 'question', 'responseLength'],
  additionalProperties: false,
};

async function localInfo(model, signal) {
  // Recheck the tag before sending any text in case it now points to a cloud model.
  if (!model || /[:-]cloud$/i.test(model)) throw localModelError(model, 'ollama_non_local');
  let info;
  try {
    info = await request('show', signal, { model });
  } catch (error) {
    signal.throwIfAborted();
    throw localModelError(model, error instanceof Error && 'status' in error && error.status === 404
      ? 'ollama_missing_model' : 'ollama_model_unavailable');
  }
  signal.throwIfAborted();
  if (!info || !isLocal(info) || !Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) {
    throw localModelError(model, 'ollama_non_local');
  }
  return info;
}

const modelRecovery = {
  ollama_missing_model: 'This tag is missing. Restore the tag or select an installed Ollama model.',
  ollama_non_local: 'Choose a local completion model or restore this tag to a local completion model.',
  ollama_model_unavailable: 'Check that Ollama is running on 127.0.0.1:11434, then retry.',
  ollama_no_tools: 'This model lacks tool support. Restore the profile or select a tool-capable local model. In Guide, you can turn off Web search to use local evidence.',
  ollama_no_vision: 'This model cannot read images. Select a vision-capable model and paste the image again.',
  ollama_unsupported_effort: 'The selected thinking effort is unavailable. Choose a supported effort or restore the profile.',
};

/** @param {string} model @param {keyof typeof modelRecovery} code */
function localModelError(model, code) {
  return Object.assign(Error('Ollama · ' + model + '. ' + modelRecovery[code]), {code});
}

/** @param {string} model @param {string | undefined} code */
function localModelFailure(model, code) {
  if (code && Object.hasOwn(modelRecovery, code)) return localModelError(model, /** @type {keyof typeof modelRecovery} */ (code)).message;
}

async function describeLocalModel(model, signal) {
  const info = await localInfo(model, signal);
  const values = info.thinking?.values ?? [];
  const efforts = values.filter(value => typeof value === 'boolean' || (typeof value === 'string' && value));
  return { id: model, name: model, efforts: efforts.some(Boolean) ? efforts : [] };
}

function ollamaUsage(response) {
  const {prompt_eval_count:input, prompt_eval_cached_count:cached, eval_count:output} = response;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const total = count(input) && count(output) ? input + output : undefined;
  if (count(total)) return {input,output,total,...(count(cached) && cached <= input && {cached})};
}

async function briefWithOllama(model, instructions, text, effort, signal, onUsage) {
  const current = await describeLocalModel(model, signal);
  if (effort !== '' && !current.efforts.includes(effort)) throw new Error('Unsupported thinking level.');
  const response = await request('chat', signal, {
    model, stream: false,
    ...(effort !== '' && { think: effort }),
    messages: [{ role: 'system', content: instructions }, { role: 'user', content: text }],
  });
  onUsage?.(ollamaUsage(response));
  const brief = response.message?.content;
  if (!response.done || response.done_reason === 'length' || typeof brief !== 'string' || !brief.trim()) {
    throw new Error('Incomplete Ollama brief.');
  }
  return brief;
}

async function assessWithOllama(model, input, signal) {
  const info = await localInfo(model, signal);
  const response = await request('chat', signal, {
    model,
    stream: false,
    ...(info.capabilities.includes('thinking') && { think: false }),
    format,
    options: { temperature: 0, num_predict: 640 },
    messages: [
      { role: 'system', content: assessmentInstructions(input) +
        '\nUse at most 20 words per sentence and short phrases for factors. Include required schema fields. Use empty strings or arrays for irrelevant fields.' },
      { role: 'user', content: JSON.stringify(input) },
    ],
  });
  input.onUsage?.(ollamaUsage(response));
  if (response.done !== true || response.done_reason === 'length' || typeof response.message?.content !== 'string') {
    throw new Error('Incomplete Ollama response.');
  }
  return {
    ...parseAdvice(response.message.content, input.allowedEfforts, input.candidateModels, input.mode),
    requestedModel: { id: model, name: model },
    responseModel: response.model || model,
    contextTurns: input.history.length,
    ...(input.handover && { contextSource: input.handover.source }),
  };
}

async function checkModeWithOllama(model, input, signal) {
  const info = await localInfo(model, signal);
  const response = await request('chat', signal, {
    model, stream:false, format:modeCheck.format,
    ...(info.capabilities.includes('thinking') && {think:false}),
    options:{temperature:0, num_predict:128},
    messages:[
      {role:'system', content:modeCheck.instructions},
      {role:'user', content:JSON.stringify(input)},
    ],
  });
  if (response.done !== true || response.done_reason === 'length' || typeof response.message?.content !== 'string') {
    throw Error('Incomplete Ollama mode check.');
  }
  return modeCheck.parseModeCheck(response.message.content);
}

module.exports = { localInfo, localModelError, localModelFailure, listLocalModels, describeLocalModel, briefWithOllama, assessWithOllama, checkModeWithOllama, ollamaUsage };
