/** @typedef {import('codex-protocol/ClientRequest').ClientRequest} Request */
/** @typedef {import('codex-protocol/ServerNotification').ServerNotification} Notification */
/** @typedef {{request(method:string,params:unknown):Promise<unknown>}} Transport */
/** @typedef {import('codex-protocol/v2/ThreadGoal').ThreadGoal} ThreadGoal */
/** @typedef {import('codex-protocol/ReasoningEffort').ReasoningEffort} Effort */

/**
 * @typedef {{
 *   'config/read': import('codex-protocol/v2/ConfigReadResponse').ConfigReadResponse,
 *   'model/list': import('codex-protocol/v2/ModelListResponse').ModelListResponse,
 *   'account/rateLimits/read': import('codex-protocol/v2/GetAccountRateLimitsResponse').GetAccountRateLimitsResponse,
 *   'account/read': import('codex-protocol/v2/GetAccountResponse').GetAccountResponse,
 *   'account/login/start': import('codex-protocol/v2/LoginAccountResponse').LoginAccountResponse,
 *   'account/login/cancel': import('codex-protocol/v2/CancelLoginAccountResponse').CancelLoginAccountResponse,
 *   'mcpServerStatus/list': import('codex-protocol/v2/ListMcpServerStatusResponse').ListMcpServerStatusResponse,
 *   'thread/start': import('codex-protocol/v2/ThreadStartResponse').ThreadStartResponse,
 *   'thread/name/set': import('codex-protocol/v2/ThreadSetNameResponse').ThreadSetNameResponse,
 *   'thread/resume': import('codex-protocol/v2/ThreadResumeResponse').ThreadResumeResponse,
 *   'thread/read': import('codex-protocol/v2/ThreadReadResponse').ThreadReadResponse,
 *   'turn/start': import('codex-protocol/v2/TurnStartResponse').TurnStartResponse,
 *   'turn/interrupt': import('codex-protocol/v2/TurnInterruptResponse').TurnInterruptResponse,
 * }} Responses
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function object(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} goal @param {unknown} threadId @returns {goal is ThreadGoal} */
function validGoal(goal, threadId) {
  return object(goal) && goal.threadId === threadId && typeof goal.objective === 'string' &&
    typeof goal.status === 'string' && ['active','paused','blocked','usageLimited','budgetLimited','complete'].includes(goal.status) &&
    typeof goal.tokensUsed === 'number' && typeof goal.timeUsedSeconds === 'number' &&
    (goal.tokenBudget === null || typeof goal.tokenBudget === 'number');
}

/** @param {import('codex-protocol/ModeKind').ModeKind} mode @param {string} model @param {Effort|''} effort
 * @returns {import('codex-protocol/CollaborationMode').CollaborationMode} */
function collaborationMode(mode, model, effort) {
  return {mode, settings:{model, reasoning_effort:effort || null, developer_instructions:null}};
}

/** @param {unknown} value @returns {value is {data:unknown[]}} */
function page(value) {
  return object(value) && (value.nextCursor == null || typeof value.nextCursor === 'string') && Array.isArray(value.data);
}

/** @param {unknown} item */
function validItem(item) {
  if (!object(item) || typeof item.id !== 'string' || typeof item.type !== 'string') return false;
  switch (item.type) {
    case 'commandExecution': return typeof item.command === 'string' &&
      (item.exitCode == null || Number.isSafeInteger(item.exitCode));
    case 'webSearch': return item.query == null || typeof item.query === 'string';
    case 'mcpToolCall': return typeof item.server === 'string' && typeof item.tool === 'string';
    case 'agentMessage': case 'plan': return typeof item.text === 'string';
    case 'fileChange': return Array.isArray(item.changes) &&
      item.changes.every(/** @param {unknown} c */ c => object(c) && typeof c.path === 'string' && object(c.kind) && (c.kind.move_path == null || typeof c.kind.move_path === 'string'));
    default: return true;
  }
}

/** @param {unknown} turn */
function validTurn(turn) {
  return object(turn) && typeof turn.id === 'string' && turn.id.length > 0 && typeof turn.status === 'string'
    && (turn.error == null || (object(turn.error) && typeof turn.error.message === 'string')) && ['inProgress','completed','failed','interrupted'].includes(turn.status)
    && (turn.items === undefined || (Array.isArray(turn.items) && turn.items.every(validItem)));
}

/** @param {Notification['method']} method @param {unknown} params */
function validEvent(method, params) {
  if (!object(params)) return false;
  if (method !== 'account/login/completed' && typeof params.threadId !== 'string') return false;
  if ((method.startsWith('item/') || method === 'error') && typeof params.turnId !== 'string') return false;
  switch (method) {
    case 'account/login/completed': return typeof params.loginId === 'string' && typeof params.success === 'boolean';
    case 'turn/started': return object(params.turn) && validTurn(params.turn) && params.turn.status === 'inProgress';
    case 'turn/completed': return object(params.turn) && validTurn(params.turn) && params.turn.status !== 'inProgress';
    case 'item/started': case 'item/completed': return validItem(params.item);
    case 'item/agentMessage/delta': case 'item/plan/delta': return typeof params.delta === 'string' && typeof params.itemId === 'string';
    case 'thread/goal/updated': return validGoal(params.goal, params.threadId);
    case 'thread/goal/cleared': return true;
    case 'thread/tokenUsage/updated': {
      const total = object(params.tokenUsage) && params.tokenUsage.total;
      return typeof params.turnId === 'string' && object(total) &&
        ['inputTokens','cachedInputTokens','outputTokens','reasoningOutputTokens','totalTokens']
          .every(key => typeof total[key] === 'number' && Number.isSafeInteger(total[key]) && total[key] >= 0);
    }
    case 'thread/status/changed': return object(params.status) &&
      (params.status.activeFlags == null || Array.isArray(params.status.activeFlags));
    case 'serverRequest/resolved': return typeof params.requestId === 'string' || Number.isSafeInteger(params.requestId);
    case 'error': return object(params.error) && typeof params.willRetry === 'boolean';
    case 'item/reasoning/summaryTextDelta': return typeof params.delta === 'string';
    default: return false;
  }
}

class CodexClient {
  /** @param {Transport} transport */
  constructor(transport) { this.transport = transport; }

  /**
   * @template {keyof Responses & Request['method']} M
   * @param {M} method
   * @param {Extract<Request,{method:M}>['params']} params
   * @param {(value:Record<string, unknown>)=>boolean} [valid]
   * @returns {Promise<Responses[M]>}
   */
  async call(method, params, valid = () => true) {
    const value = await this.transport.request(method, params);
    if (!object(value) || !valid(value)) throw Error('Invalid Codex response to ' + method);
    return /** @type {Responses[M]} */ (value);
  }

  async supportsPlan() {
    const result = await this.transport.request('collaborationMode/list', {});
    return object(result) && Array.isArray(result.data) && result.data.some(preset => object(preset) && preset.mode === 'plan');
  }

  /** @param {string} threadId */
  async getGoal(threadId) {
    const result = await this.transport.request('thread/goal/get', {threadId});
    if (object(result) && (result.goal === null || validGoal(result.goal, threadId))) return result.goal;
    throw Error('Invalid Codex goal response.');
  }

  /** @param {string} threadId @param {'active'|'paused'} status @param {string} [objective] */
  async setGoal(threadId, status, objective) {
    const result = await this.transport.request('thread/goal/set', {threadId, status, origin:'user',
      ...(objective !== undefined && {objective})});
    if (object(result) && validGoal(result.goal, threadId)) return result.goal;
    throw Error('Invalid Codex goal response.');
  }

  /** @param {string} threadId @param {string} model @param {Effort|''} effort */
  configureGoal(threadId, model, effort) {
    return this.transport.request('thread/settings/update', {threadId, collaborationMode:collaborationMode('default', model, effort)});
  }

  /** @param {string} cwd */
  config(cwd) { return this.call('config/read', { cwd }, r => object(r.config)); }
  /** @param {string|null} cursor @param {boolean} includeHidden */
  models(cursor, includeHidden) {
    return this.call('model/list', {cursor, includeHidden}, r => page(r) &&
      r.data.every(/** @param {unknown} m */ m => object(m) && typeof m.model === 'string' &&
        Array.isArray(m.supportedReasoningEfforts) && m.supportedReasoningEfforts.every(
          /** @param {unknown} e */ e => object(e) && typeof e.reasoningEffort === 'string')));
  }
  rateLimits() { return this.call('account/rateLimits/read', undefined, r => object(r.rateLimits)); }
  account() { return this.call('account/read', {refreshToken:false}, r =>
    typeof r.requiresOpenaiAuth === 'boolean' && (r.account === null || (object(r.account) && typeof r.account.type === 'string'))); }
  login() { return this.call('account/login/start', {type:'chatgpt'}, r => typeof r.loginId === 'string' && typeof r.authUrl === 'string'); }
  /** @param {string} loginId */
  cancelLogin(loginId) { return this.call('account/login/cancel', {loginId}, r => r.status === 'canceled' || r.status === 'notFound'); }
  /** @param {string|null} cursor */
  tools(cursor) { return this.call('mcpServerStatus/list', {cursor}, r => page(r) &&
    r.data.every(/** @param {unknown} s */ s => object(s) && typeof s.name === 'string' && object(s.tools))); }
  /** @param {string} cwd @param {string} model @param {string} developerInstructions */
  start(cwd, model, developerInstructions) { return this.call('thread/start', {cwd, model, developerInstructions}, r => object(r.thread) && typeof r.thread.id === 'string' && r.thread.id.length > 0); }
  /** @param {string} threadId @param {string} name */
  setThreadName(threadId, name) { return this.call('thread/name/set', {threadId, name}); }
  /** @param {string} threadId @param {string} cwd @param {string} model @param {string} developerInstructions */
  resume(threadId, cwd, model, developerInstructions) { return this.call('thread/resume', {threadId, cwd, model, developerInstructions}, r => object(r.thread) && r.thread.id === threadId); }
  /** @param {string} threadId */
  read(threadId) { return this.call('thread/read', {threadId, includeTurns:true}, r =>
    object(r.thread) && r.thread.id === threadId && Array.isArray(r.thread.turns) && r.thread.turns.every(/** @param {unknown} t */ t => object(t) && validTurn(t) && Array.isArray(t.items))); }
  /** @param {string} threadId @param {string} model @param {string} text
   * @param {import('codex-protocol/ReasoningEffort').ReasoningEffort|''} effort @param {string} [clientUserMessageId]
   * @param {string[]} [images] @param {import('codex-protocol/ModeKind').ModeKind} [mode] */
  turn(threadId, model, text, effort, clientUserMessageId, images = [], mode) {
    /** @type {import('codex-protocol/v2/UserInput').UserInput[]} */
    const input = text.trim() || !images.length ? [{type:'text', text, text_elements:[]}] : [];
    for (const url of images) input.push({type:'image', url});
    return this.call('turn/start', {threadId, model, input,
      ...(effort && {effort}), ...(clientUserMessageId && {clientUserMessageId}),
      ...(mode && {collaborationMode:collaborationMode(mode, model, effort)})}, r => validTurn(r.turn));
  }
  /** @param {string} threadId @param {string} turnId */
  interrupt(threadId, turnId) { return this.call('turn/interrupt', {threadId, turnId}); }
}

module.exports = { CodexClient, validEvent };
