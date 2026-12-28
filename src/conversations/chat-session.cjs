const { validResponseLength } = require('../../media/response-length.cjs');
const { randomUUID } = require('node:crypto');
const { Research } = require('../workspace/research.cjs');
const { OpenAI } = require('openai');
const { turnText } = require('../handover/handover.cjs');
const { isUsageLimit } = require('../providers/chatgpt-assessment.cjs');
const { localModelFailure } = require('../providers/ollama-assessment.cjs');
const {searchNotRun, searchEmpty, searchUnavailable} = require('../providers/searxng.cjs');
const {aggregateUsage} = require('../usage/metrics.cjs');

const streamIntervalMs = Math.round(1000 / 30);

const failureMessages = {
  timeout: 'ChatGPT sent no updates for two minutes.',
  network: 'The connection to ChatGPT was interrupted.',
  usage: 'ChatGPT plan usage is unavailable. Check your ChatGPT usage settings.',
  connection: 'Reconnect to ChatGPT to continue.',
  response: 'ChatGPT could not finish this reply.',
};

function failureReason(error, connected) {
  if (isUsageLimit(error)) return 'usage';
  if (!connected) return 'connection';
  if (error?.name === 'TimeoutError' || error instanceof OpenAI.APIConnectionTimeoutError) return 'timeout';
  if (error instanceof OpenAI.APIConnectionError) return 'network';
  return 'response';
}

// API messages and arbitrary field values can echo private request content.
const diagnosticCodes = new Set([
  'subscription_sharing_unsupported_capability', 'subscription_sharing_usage_limit_exceeded',
  'subscription_sharing_usage_unavailable', 'subscription_sharing_route_not_supported',
  'subscription_sharing_invalid_user', 'subscription_sharing_user_unavailable',
  'chatpass_v2_scope_not_authorized', 'chatpass_v2_invalid_authorization_context',
  'invalid_request_error', 'invalid_value', 'invalid_tool', 'invalid_function_parameters',
  'unsupported_value', 'unsupported_parameter', 'missing_required_parameter', 'model_not_found',
  'context_length_exceeded', 'rate_limit_exceeded', 'server_error', 'content_filter',
  'ollama_unavailable', 'ollama_stream_error', 'ollama_length', 'ollama_interrupted',
  'ollama_round_limit', 'ollama_batch_limit', 'ollama_tools_disabled', 'ollama_unknown_tool',
  'ollama_missing_model', 'ollama_non_local', 'ollama_model_unavailable', 'ollama_no_tools', 'ollama_unsupported_effort',
  'ollama_no_vision',
  'searxng_unavailable', 'ollama_search_permission',
]);

function failureDetails(error) {
  const details = {};
  if (Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) details.status = error.status;
  if (['response.failed','response.incomplete','error','stream.ended','response.empty'].includes(error.event)) {
    details.event = error.event;
  }
  if (['max_output_tokens','content_filter'].includes(error.incomplete)) details.incomplete = error.incomplete;
  if (typeof error.code === 'string') {
    details.code = diagnosticCodes.has(error.code) ? error.code : 'other';
  }
  if (typeof error.param === 'string') {
    details.param = /^(?:tools|input|model|reasoning|include|tool_choice)(?:\[\d{1,5}\]|\.(?:tools|type|name|parameters|effort|role|content|strict|description)){0,10}$/.test(error.param)
      ? error.param : 'other';
  }
  return details;
}

const {guideRoute, diagnosticProfile, qwenProfiles} = require('../providers/local-routing.cjs');

function localSearchDecision(route, continuing, attachment, web) {
  if (!route) return 'fixed-model';
  if (continuing) return 'continuation';
  if (route.tag === qwenProfiles.review) return 'review';
  if (!route.publicSearch) return 'no-public-request';
  if (attachment) return 'attachment';
  return web ? 'allowed' : 'web-off';
}

class ChatSession {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #streamTimer;
  /** @type {{entryId:string, modelId:string, urls:string[]} | undefined} */
  #recentImages;

  /** @type {(() => string | false | undefined) | undefined} */
  workspace;
  /** @type {(() => {web?:boolean, files?:boolean, skills?:boolean, automaticFileChanges?:boolean, root?:string}) | undefined} */
  preferences;
  /** @type {(() => object[]) | undefined} */
  tasks;
  /** @type {Pick<import('../usage/metrics.cjs').Metrics, 'record'> | undefined} */
  metrics;

  /**
   * @param {() => void} onChange
   * @param {(record:{entries:object[]}, revision?:number) => void} [onSave]
   * @param {(reason:string, attempt:number, details:object) => void} [onFailure]
   * @param {(event:string, details:object) => void} [log]
   * @param {Partial<Pick<ChatSession, 'workspace'|'preferences'|'metrics'>> & {
   *   conversationRows?:()=>{entry:any,index:number,mode:string}[], conversationInfo?:()=>object, nextConversationTurn?:()=>number,
   *   editFile?:import('../workspace/guide-file-edits.cjs').GuideFileEdit
   * }} [options]
   */
  constructor(connection, onChange, onSave = () => {}, onFailure = () => {}, log = () => {}, options = {}) {
    const { workspace, preferences, metrics } = options;
    this.connection = connection;
    this.onChange = onChange;
    this.onSave = onSave;
    this.onFailure = onFailure;
    this.log = log;
    this.workspace = workspace;
    this.preferences = preferences;
    this.metrics = metrics;
    this.conversationRows = options.conversationRows;
    this.conversationInfo = options.conversationInfo;
    this.nextConversationTurn = options.nextConversationTurn;
    this.editFile = options.editFile;
    /** @type {{web:boolean, files:boolean, skills?:boolean, automaticFileChanges?:boolean}} */
    this.access = {web:!connection.local, files:false};
    this.attempt = 0;
    this.entries = [];
    this.toolCalls = 0;
    this.historyRevision = 0;
    this.conversationRevision = 0;
  }

  /** @param {{web:boolean, files?:boolean, skills?:boolean, automaticFileChanges?:boolean, root?:string}} access */
  setAccess({web, files, skills, automaticFileChanges, root}) {
    if (this.active || typeof web !== 'boolean') return false;
    const folder = this.workspace?.();
    if (files !== undefined && (typeof files !== 'boolean' || !folder || root !== folder)) return false;
    if ([skills, automaticFileChanges].some(value => value !== undefined &&
        (typeof value !== 'boolean' || !folder || root !== folder || folder !== this.chosenRoot || !this.access.files))) return false;
    const enabled = files ?? this.access.files;
    const includeSkills = enabled && folder === this.chosenRoot && (skills ?? this.access.skills);
    const automatic = enabled && folder === this.chosenRoot && (automaticFileChanges ?? this.access.automaticFileChanges);
    this.access = {web:(!this.connection.local || this.connection.local.automatic === true) && web, files:enabled,
      ...(includeSkills && {skills:true}), ...(automatic && {automaticFileChanges:true})};
    if (files !== undefined) this.chosenRoot = folder;
    this.log('Chat access selected', this.access);
    this.onChange();
    return true;
  }

  resetAccess(reason) {
    const folder = this.workspace?.();
    const saved = this.preferences?.();
    this.chosenRoot = folder && saved?.root === folder ? folder : undefined;
    const files = !!this.chosenRoot && saved?.files === true;
    this.access = {web:this.connection.local ? this.connection.local.automatic === true && saved?.web === true : saved?.web !== false, files,
      ...(files && saved?.skills === true && {skills:true}),
      ...(files && saved?.automaticFileChanges === true && {automaticFileChanges:true})};
    this.log('Chat access reset', {reason, ...this.access});
  }

  get continuationId() {
    const entry = this.entries.at(-1);
    if (entry?.imageCount && this.#recentImages?.entryId !== entry.id) return;
    if (!this.active && !entry?.reviewTask && ['failed', 'interrupted'].includes(entry?.status) && entry.reply?.trim()) {
      return this.attempt;
    }
  }

  snapshot() {
    const root = this.workspace?.() || undefined;
    const local = this.connection.local;
    const hasCurrentUsage = this.usageEntryId && this.entries.at(-1)?.id === this.usageEntryId;
    return {
      type: 'chatState', ...(local && {ollama:local.tag, automaticOllama:local.automatic === true}),
      ...this.conversationInfo?.(),
      access:this.access, root, workspaceAvailable:!!root,
      askFiles:!!root && this.chosenRoot !== root, tasks:this.tasks?.(),
      continuationId: this.continuationId,
      entries: this.entries,
      historyRevision: this.historyRevision,
      conversationRevision: this.conversationRevision,
      busy: !!this.active,
      stopping: !!this.active?.signal.aborted,
      tokenUsage: hasCurrentUsage ? this.tokenUsage : undefined,
      toolCalls: hasCurrentUsage ? this.toolCalls : undefined,
    };
  }

  send(draft, effort, attachment, _task, options) {
    return this.start({ id: randomUUID(), draft, proposal:true, ...(attachment && { attachment }), reply: '' }, effort, false, options);
  }

  draftModels() {
    return (this.connection.models ?? []).filter(model => model.efforts.length);
  }

  draftModel(id) {
    const selected = this.connection.chatModel;
    return id === selected?.id ? selected : this.draftModels().find(model => model.id === id);
  }

  continueReply({ continuationId, modelId, effort }) {
    if (!Number.isSafeInteger(continuationId) || continuationId !== this.continuationId ||
        modelId !== this.connection.chatModel?.id) return false;
    return this.start(this.entries.at(-1), effort, true);
  }

  /** @param {any} entry @param {string} effort @param {boolean} continuing @param {any} options */
  start(entry, effort, continuing = false, options = {}) {
    const selected = options.modelId === undefined ? this.connection.chatModel : this.draftModel(options.modelId);
    if (!selected || this.active) return false;
    if (selected.efforts.length ? !selected.efforts.includes(effort) : effort !== '') return false;
    const local = this.connection.local;
    const route = local?.automatic ? guideRoute(entry.draft, entry.reviewTask || options.reviewPrompt) : undefined;
    const tag = local && ((route && continuing && entry.ollama) || route?.tag || selected.tag || local.tag);
    const model = tag && tag !== selected.tag ? {...selected, id:'ollama/' + tag, tag, name:tag} : selected;
    const images = options.images ?? (continuing && this.#recentImages?.entryId === entry.id ? this.#recentImages?.urls : undefined);
    const recent = this.#recentImages;
    function userMessage(content, imageUrls) {
      return {role:'user', content, ...(imageUrls && {imageUrls})};
    }

    const entryForReview = entry.reviewTask;
    const tasks = this.tasks?.() ?? [];
    const rows = this.conversationRows?.() ?? this.entries.map((entry, index) => ({entry, index, mode:'chat'}));
    const workTasks = new Set(rows.filter(({mode, entry}) => mode === 'codex' && entry.status === 'completed').map(({entry}) => entry.taskId));
    const shared = tasks.filter(task => task.id !== entryForReview && task.share !== false && task.summary);
    const taskResult = task => ({role:'assistant', content:'Codex task result · ' + task.summary});
    const history = rows.flatMap(({entry, index, mode}) => {
      if (entry.status !== 'completed') return [];
      if (mode === 'codex' && entry.taskId) return shared.filter(task => task.id === entry.taskId).map(taskResult);
      if (!entry.reply?.trim()) return [];
      const imageUrls = !images && !options.reviewPrompt && mode === 'chat' && recent &&
        recent.entryId === entry.id && recent.modelId === model.id ? recent.urls : undefined;
      const content = mode === 'chat' ? turnText(entry) : entry.draft;
      return [
        userMessage(content || (entry.imageCount && !imageUrls ? '[Pasted image]' : ''), imageUrls),
        {role:'assistant', content:entry.reply},
        ...shared.filter(task => mode === 'chat' && task.index === index && !workTasks.has(task.id)).map(taskResult),
      ];
    });
    history.push(userMessage(options.reviewPrompt ?? turnText(entry), images));
    if (continuing) {
      history.push({ role: 'assistant', content: entry.reply }, {
        role: 'user',
        content: 'Continue your interrupted answer exactly where it stopped. Return only the remaining text, including any necessary leading whitespace. Do not repeat or introduce the continuation.',
      });
    } else {
      if (images) {
        entry.imageCount = images.length;
        this.#recentImages = {entryId:entry.id, modelId:model.id, urls:images};
      }
      if (!options.reviewPrompt) {
        const length = validResponseLength(options.responseLength) ? options.responseLength : this.connection.responseLength;
        entry.responseLength = validResponseLength(length) ? length : 'balanced';
      }
      entry.startedAt = this.nextConversationTurn?.() ?? Date.now();
      this.entries.push(entry);
    }
    if (tag) entry.ollama = tag;
    Object.assign(entry, { modelId:model.id, effort, status: 'inProgress', error: '' });
    if (route?.reviewWithSearch) {
      entry.searchNotice = 'This review skips web search. Send a separate public request starting with “Search the web” to look it up.';
    }
    const controller = new AbortController();
    this.active = controller;
    this.usageEntryId = entry.id;
    this.tokenUsage = undefined;
    this.toolCalls = 0;
    this.attempt++;
    const continuationRevision = continuing ? this.historyRevision : undefined;
    this.onSave({ entries: this.entries }, continuationRevision);
    this.onChange();
    void this.runTurn(entry, model, history, controller, continuationRevision, options, route, local);
    return true;
  }

  #scheduleStreamUpdate() {
    // Keep the first deadline so a continuous stream still publishes progress.
    this.#streamTimer ??= setTimeout(() => {
      this.#streamTimer = undefined;
      this.onChange();
    }, streamIntervalMs);
  }

  #cancelStreamUpdate() {
    clearTimeout(this.#streamTimer);
    this.#streamTimer = undefined;
  }

  async runTurn(entry, model, history, controller, continuationRevision, options, route, local) {
    const { signal } = controller;
    const prefix = entry.reply;
    const priorReferences = local && entry.references?.slice();
    const attempt = this.attempt;
    const started = Date.now();
    const usage = [];
    /** @type {Research | undefined} */
    let research;
    const searchDecision = local && localSearchDecision(route, continuationRevision !== undefined, entry.attachment || entry.imageCount, this.access.web);
    try {
      const access = this.access;
      const root = this.workspace?.();
      const publicSearch = searchDecision === 'allowed';
      const toolAccess = local ? {...access, web:publicSearch} : access;
      research = continuationRevision !== undefined ? undefined :
        new Research(toolAccess, root, () => this.access === access && this.connection.local === local &&
          (!publicSearch || this.access.web === true) &&
          (!access.files || (!!root && root === this.chosenRoot && this.workspace?.() === root)), ref => {
          if (signal.aborted || this.active !== controller) return;
          entry.references ??= [];
          if (!entry.references.some(r => JSON.stringify(r) === JSON.stringify(ref))) {
            entry.references.push(ref);
            this.#scheduleStreamUpdate();
          }
        }, (tool, outcome) => {
          if (this.active === controller) {
            this.toolCalls++;
            if (!signal.aborted) this.#scheduleStreamUpdate();
          }
          this.log('Chat research tool', {attempt, tool, outcome});
        }, options.reviewPrompt || entry.reviewTask ? undefined : this.editFile, change => {
          if (this.active !== controller) return;
          (entry.fileChanges ??= []).push(change);
          if (!signal.aborted) this.#scheduleStreamUpdate();
        });
      if (research && publicSearch) research.localSearchDraft = entry.draft;
      if (searchDecision === 'attachment') {
        entry.searchNotice = 'Web search was skipped for this attachment. Send a separate public request to look it up.';
      } else if (searchDecision === 'web-off') {
        entry.searchNotice = 'Web search is off. Enable it and send a public request to look it up.';
      }
      const web = toolAccess.web;
      this.log('Chat reply started', {attempt, ...access, workspaceAvailable:!!root,
        continuation:continuationRevision !== undefined,
        ...(local && {profile:diagnosticProfile(entry.ollama), searchDecision}),
        tools:research ? ['local_time', ...(web ? ['web_search'] : []), ...(access.files ? ['workspace'] : [])] : []});
      const review = options.reviewPrompt ? options.reviewReply ?? {} : undefined;
      const reply = await this.connection.reply(model, history, entry.effort, signal, delta => {
        if (signal.aborted || this.active !== controller) return;
        entry.reply += delta;
        this.#scheduleStreamUpdate();
      }, research, u => {
        if (signal.aborted || this.active !== controller) return;
        usage.push(u);
        this.tokenUsage = aggregateUsage(usage);
        this.#scheduleStreamUpdate();
      }, review, validResponseLength(entry.responseLength) ? entry.responseLength : undefined);
      signal.throwIfAborted();
      if (research?.publicSearchOutcome === 'empty') entry.searchNotice = searchEmpty;
      if (research?.publicSearchOutcome === 'rejected') entry.searchNotice = searchNotRun;
      if (research?.hostedSearch?.outcome === 'no-links') {
        entry.searchNotice = 'Web search finished without source links.';
      } else if (research?.hostedSearch?.outcome === 'not-searched') {
        entry.searchNotice = 'ChatGPT did not complete a web search for this reply.';
      }
      if (reply) entry.reply = prefix + reply;
      if (!entry.reply.slice(prefix.length).trim()) {
        if (research?.emptyOutput) this.log('Chat empty output', {attempt, types:research.emptyOutput});
        throw Object.assign(new Error('Empty response.'), {event:'response.empty'});
      }
      options.parseReview?.(entry);
      entry.status = 'completed';
      this.historyRevision++;
    } catch (error) {
      entry.status = signal.aborted ? 'interrupted' : 'failed';
      if (local) {
        if (priorReferences) entry.references = priorReferences;
        else delete entry.references;
      }
      if (!signal.aborted) {
        const reason = failureReason(error, this.connection.chatModel);
        const details = failureDetails(error);
        entry.error = failureMessages[reason];
        if (entry.ollama) {
          if (details.code === 'ollama_round_limit' || details.code === 'ollama_batch_limit') {
            entry.error = 'Guide reached its research limit before finishing the reply. Try narrowing the request or naming the files to inspect.';
          } else if (details.code === 'searxng_unavailable') {
            entry.error = searchUnavailable;
          } else if (details.code === 'ollama_search_permission') {
            entry.error = 'Web search permission changed. Review Guide access before retrying with ' + entry.ollama + '.';
          } else if (details.code === 'ollama_interrupted' || details.code === 'ollama_length') {
            entry.error = 'Ollama stopped before completing the reply with ' + entry.ollama +
              (entry.reply.trim() ? '. Continue the partial reply or resend a shorter request.' : '. Resend a shorter request.');
          } else {
            entry.error = localModelFailure(entry.ollama, details.code) ??
              'Ollama could not finish this reply with ' + entry.ollama + '. Check the local server and model.';
          }
        }
        if (continuationRevision === undefined && details.code === 'subscription_sharing_unsupported_capability' && this.access.web &&
            /^(tools|input\[0\]\.tools)/.test(details.param)) {
          entry.error = 'ChatGPT rejected a tool. Try turning off web search and sending again.';
        }
        if (!entry.ollama && reason === 'response' && details.status === 400 && details.param === 'tools') {
          entry.error = 'ChatGPT rejected the research tools. Try another Guide model or use Codex to review workspace files.';
        }
        this.onFailure(reason, attempt, details);
      }
    } finally {
      this.#cancelStreamUpdate();
      this.metrics?.record('chat', {...options, start:started,
        model:model.id, effort:entry.effort, toolCalls:this.toolCalls,
        turn:entry.id, origin:continuationRevision !== undefined ? entry.id : options.origin,
        status:entry.status, chars:entry.attachment?.text.length, usage});
      this.log('Chat reply finished', {attempt, status:entry.status, toolCalls:this.toolCalls, elapsedMs:Date.now()-started,
        ...(!local && research?.access.web && {
          searchOutcome:research.hostedSearch?.outcome === 'pending' ? entry.status : research.hostedSearch?.outcome ?? 'not-requested',
          sourceLinks:research.hostedSearch?.links ?? 0,
        }),
        ...(local && {
          profile:diagnosticProfile(entry.ollama), searchDecision, lookups:research?.publicSearchDispatched ? 1 : 0,
          searchOutcome:research?.publicSearchOutcome ??
            (searchDecision === 'allowed' && signal.aborted ? 'cancelled' : 'not-run'),
        })});
      this.active = undefined;
      this.onSave({ entries: this.entries }, continuationRevision);
      options.onReviewed?.();
      this.onChange();
    }
  }

  stop() {
    if (!this.active || this.active.signal.aborted) return;
    this.#cancelStreamUpdate();
    this.active.abort();
    this.onChange();
  }

  newConversation() {
    this.restoreConversation();
  }

  removeTurn(index) {
    const [entry] = this.entries.splice(index, 1);
    if (this.#recentImages?.entryId === entry.id) this.#recentImages = undefined;
    this.historyRevision++;
    this.attempt++;
    this.onChange();
  }

  restoreConversation(record) {
    if (this.active) return;
    this.resetAccess(record ? 'conversation restored' : 'new conversation');
    this.entries = record?.entries ?? [];
    this.usageEntryId = undefined;
    this.tokenUsage = undefined;
    this.toolCalls = 0;
    this.#recentImages = undefined;
    this.historyRevision++;
    this.attempt++;
    this.conversationRevision++;
    this.onChange();
  }
}

module.exports = { ChatSession };
