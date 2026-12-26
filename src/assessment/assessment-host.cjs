const { errorCode } = require('../errors.cjs');
const {isUsageLimit} = require('../providers/chatgpt-assessment.cjs');
const { recentAssessmentHistory } = require('./assessment-history.cjs');
const assessmentModes = ['chat', 'codex'];
const assessmentTriggers = ['automatic', 'manual'];
const localOutcomes = ['clarification', 'recommendation', 'no-suggestion'];
const logModelId = id => typeof id === 'string' && /^[a-z0-9._-]{1,128}$/i.test(id) ? id : 'unknown';

function createAssessments({webview, log, chat, session, tasks, handover, codexStore, assessment, metrics, getChecker,
  conversation = /** @type {import('../conversations/conversation-stream.cjs').ConversationStream | undefined} */ (undefined)}) {
  const pending = new Map();

  function recordLocal(message) {
    if (assessmentModes.includes(message.mode) && assessmentTriggers.includes(message.trigger) &&
        localOutcomes.includes(message.outcome)) {
      metrics.record('check',{start:Date.now()-(Number.isSafeInteger(message.elapsedMs) ? Math.min(60000, Math.max(0,message.elapsedMs)) : 0),
        provider:'rules', checkId:message.checkId, status:message.outcome, recommendation:message.effort});
      log.info('Local Effort Check finished', {
        mode: message.mode, trigger: message.trigger, outcome: message.outcome,
      });
    }
  }

  function cancelAssessment(reason) {
    for (const scope of pending.keys()) cancel(scope, reason);
  }

  /** @param {{requestId:number, checkId?:string, reason?:string}} request */
  function cancelRequest({requestId, checkId, reason}) {
    for (const [scope, request] of pending) {
      if (request.requestId === requestId && request.checkId === checkId) cancel(scope, reason === 'timeout' ? 'sidebar timed out' : 'composer changed');
    }
  }

  function cancel(scope, reason) {
    const pendingAssessment = pending.get(scope);
    if (!pendingAssessment) return;
    const { requestId, checkId, controller, started } = pendingAssessment;
    pending.delete(scope);
    controller.abort();
    log.info('Effort Check cancelled', { requestId, reason, elapsedMs: Date.now() - started });
    void webview.postMessage({ type: 'assessmentResult', requestId, checkId, cancelled: true });
  }
  async function assess(message) {
    const { requestId, checkId, draft, mode, trigger } = message;
    if (!Number.isSafeInteger(requestId) || typeof draft !== 'string' ||
        draft.length > 32000 || !assessmentModes.includes(mode)) return;
    const checker = getChecker();
    if (message.localProvider !== checker?.provider || message.localModel !== checker?.model) {
      return webview.postMessage({ type: 'assessmentResult', requestId, checkId, cancelled: true });
    }
    const proposal = mode === 'codex' && tasks.valid(tasks.preview) &&
      tasks.preview.attachment.id === message.attachmentId ? tasks.preview : undefined;
    const attachment = proposal?.attachment ?? handover.attachment(mode, message.attachmentId);
    if (message.attachmentId && !attachment) {
      return webview.postMessage({ type: 'assessmentResult', requestId, checkId, cancelled: true });
    }
    const scope = proposal ? 'task' : 'composer';
    cancel(scope, 'superseded');
    const controller = new AbortController();
    const started = Date.now();
    pending.set(scope, { requestId, checkId, controller, started });
    const timeout = AbortSignal.timeout(45000);
    const signal = AbortSignal.any([controller.signal, timeout]);
    const isChat = mode === 'chat';
    const source = isChat ? chat : session;
    const historyVersion = () => proposal || !conversation ? source.historyRevision : handover.revision();
    const historyRevision = historyVersion();
    const entries = proposal ? codexStore.records.get(attachment.destinationId)?.entries ?? [] :
      conversation?.rows(mode).filter(({mode:route, entry}) => !isChat || route === 'chat' || !entry.taskId)
        .map(({entry}) => entry) ?? source.entries;
    const history = recentAssessmentHistory(entries);
    const selectedModel = () => proposal?.model ?? (isChat ? chat.connection?.chatModel ?? assessment.chatModel : session.model);
    const target = () => message.targetModelId === undefined ? selectedModel() : source.draftModel?.(message.targetModelId);
    const model = target();
    const allowedEfforts = model?.efforts ?? [];
    const candidates = () => source.draftModels?.() ?? [];
    const workDefault = model => !isChat && model?.efforts.includes(model.defaultEffort)
      ? {defaultEffort:model.defaultEffort} : {};
    const candidate = model => ({
      id:model.id, name:model.name, efforts:model.efforts, ...workDefault(model),
      ...(model.tag && {tools:model.tools, vision:model.vision}),
      ...(model.profile && {profile:model.profile}),
      ...(model.configuredContext && {configuredContext:model.configuredContext}),
    });
    const candidateModels = candidates().map(candidate);
    const snapshot = () => JSON.stringify([selectedModel(), target(), candidates()]);
    const capabilitySnapshot = snapshot();
    const access = isChat ? chat.access : undefined;
    const current = () => historyVersion() === historyRevision && snapshot() === capabilitySnapshot &&
      (!isChat || chat.access === access) && (!proposal || tasks.valid(proposal));
    log.info('Effort Check started', {
      requestId,
      mode,
      ...(isChat && {access:chat.access}),
      trigger: assessmentTriggers.includes(trigger) ? trigger : 'unknown',
      model: checker?.provider ?? logModelId(assessment.model?.id),
      targetModel: logModelId(model?.id),
      allowedEfforts,
      contextTurns: history.length,
    });
    try {
      const usage = [];
      if (model?.efforts.length && !candidateModels.some(candidate => candidate.id === model.id)) {
        candidateModels.push(candidate(model));
      }
      const input = { draft, mode, allowedEfforts, history, onUsage:u => usage.push(u), ...(isChat && {access:chat.access}),
        ...(model && {targetModel:model.id, ...workDefault(model), ...(model.profile && {targetProfile:model.profile})}),
        ...(model && candidateModels.some(candidate => candidate.id !== model.id) &&
          {candidateModels}),
        ...(attachment && { handover: { source: attachment.source, text: attachment.text } }),
      };
      let result = await (checker ?? assessment).assess(input, signal);
      timeout.throwIfAborted();
      if (controller.signal.aborted) return;
      if (!current()) return cancel(scope, 'assessment context changed');
      if (result?.advice?.effort) {
        const recommended = (!input.candidateModels && result.advice.modelId === undefined) || result.advice.modelId === model?.id
          ? model : input.candidateModels?.find(candidate => candidate.id === result.advice.modelId);
        result = recommended?.efforts.includes(result.advice.effort)
          ? {...result, advice:{...result.advice, modelId:recommended.id}}
          : {...result, advice:null, outcome:'unsupported-effort'};
      }
      metrics.record('check',{start:started, checkId, provider:checker?.provider ?? 'chatgpt',
        model:result?.requestedModel?.id, status:result?.outcome, recommendation:result?.advice?.effort,
        recommendedModel:result?.advice?.modelId, usage});
      log.info('Effort Check finished', {
        requestId, outcome: result?.outcome ?? 'unavailable', elapsedMs: Date.now() - started,
      });
      await webview.postMessage({ type: 'assessmentResult', requestId, checkId, result });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!current()) return cancel(scope, 'assessment context changed');
      const code = timeout.aborted || error instanceof Error && error.name === 'TimeoutError' ? 'timeout'
        : checker?.provider === 'apple' && errorCode(error) === 'context' ? 'apple-context'
        : errorCode(error) === 'invalid-assessment' ? 'invalid-response'
        : checker ? checker.provider
        : isUsageLimit(error) ? 'usage' : 'unavailable';
      metrics.record('check',{start:started, provider:checker?.provider ?? 'chatgpt',status:'failed'});
      log.warn('Effort Check failed', { requestId, outcome: code, elapsedMs: Date.now() - started });
      await webview.postMessage({ type: 'assessmentResult', requestId, checkId, error: code });
    } finally {
      if (pending.get(scope)?.controller === controller) pending.delete(scope);
    }
  }

  return {assess, cancelAssessment, cancelRequest, recordLocal};
}

module.exports = {createAssessments, assessmentModes, assessmentTriggers};
