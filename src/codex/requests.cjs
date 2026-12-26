const permission = 'item/permissions/requestApproval';
const question = 'item/tool/requestUserInput';
const mcp = 'mcpServer/elicitation/request';
const supported = new Set([permission, question, mcp, 'item/commandExecution/requestApproval', 'item/fileChange/requestApproval']);

function cancel(method) {
  if (method === permission) return { permissions: {}, scope: 'turn' };
  if (method === question) return { answers: {} };
  if (method === mcp) return { action:'cancel', content:null, _meta:null };
  return { decision:'cancel' };
}

class RequestCoordinator {
  pending = new Map();
  queue = Promise.resolve();

  resolve(id) { this.pending.get(id)?.abort(); }
  clear() { for (const controller of this.pending.values()) controller.abort(); }

  handle(id, method, valid, prompt) {
    if (!supported.has(method)) return undefined;
    if (!valid() || this.pending.has(id)) return cancel(method);
    const controller = new AbortController();
    this.pending.set(id, controller);
    const current = () => !controller.signal.aborted && valid();
    const run = async () => {
      try {
        if (!current()) return cancel(method);
        const result = await prompt(controller.signal);
        return current() && result ? result : cancel(method);
      } finally {
        this.pending.delete(id);
      }
    };
    const response = this.queue.then(run);
    this.queue = response.catch(() => {});
    return response;
  }
}

/** @param {(request:object, signal:AbortSignal) => Promise<any>} [present] */
async function promptRequest(vscode, method, p, item, signal, present) {
  const source = new vscode.CancellationTokenSource();
  const stop = () => source.cancel();
  signal.addEventListener('abort', stop);
  const pick = async (title, labels, multi = false) => {
    signal.throwIfAborted();
    return vscode.window.showQuickPick(labels, {title, canPickMany:multi, ignoreFocusOut:true}, source.token);
  };
  const input = (title, prompt, password = false, validateInput) => {
    signal.throwIfAborted();
    return vscode.window.showInputBox({title, prompt, password, validateInput, ignoreFocusOut:true}, source.token);
  };
  try {
    return await reviewRequest({
      pick, input, present,
      openExternal: url => vscode.env.openExternal(vscode.Uri.parse(url)),
    },method,p,item,signal);
  } finally {
    signal.removeEventListener('abort', stop);
    source.dispose();
  }
}

/** @param {{pick:Function, input:Function, openExternal:Function, confirmDetails?:Function,
 *   present?:(request:object, signal:AbortSignal) => Promise<any>}} ui */
async function reviewRequest({pick,input,openExternal,confirmDetails,present}, method, p, item, signal) {
  signal.throwIfAborted();
  if (method === question) {
    const answers = Object.create(null);
    if (present) {
      if (!p.questions?.length) return;
      const questions = p.questions.map(q => ({
        header:q.header, question:q.question, secret:!!q.isSecret, other:!!q.isOther,
        options:q.options?.map(o => ({label:o.label, description:o.description})) ?? [],
      }));
      const response = await present({kind:'question', title:questions.length === 1 ? 'Codex has a question' : 'Codex has questions', questions},signal);
      if (!Array.isArray(response?.answers) || response.answers.length !== p.questions.length) return;
      for (const [index,q] of p.questions.entries()) {
        const answer = response.answers[index];
        if (typeof answer !== 'string' || (q.options?.length && !q.isOther && !q.options.some(o => o.label === answer))) return;
        answers[q.id] = {answers:[answer]};
      }
      return {answers};
    }
    for (const q of p.questions) {
      let answer;
      if (q.options?.length) {
        const options = q.options.map(o => ({label:o.label, detail:o.description}));
        if (q.isOther) options.push({label:'Other…', custom:true});
        const choice = await pick(q.header + ' · ' + q.question, options);
        if (!choice) return;
        if (!choice.custom) answer = choice.label;
      }
      answer ??= await input(q.header, q.question, q.isSecret);
      if (answer === undefined) return;
      answers[q.id] = {answers:[answer]};
    }
    return {answers};
  }
  if (method === mcp) {
    if (!['url','form'].includes(p.mode) || !p.serverName) throw Error('Malformed MCP request');
    const title = 'MCP · ' + p.serverName;
    const url = p.mode === 'url' ? new URL(p.url) : null;
    if (url && (url.protocol !== 'https:' || url.username || url.password)) throw Error('Unsupported MCP URL');
    const accept = url ? 'Open ' + url.href : 'Review form';
    const choice = await pick(title + ' · ' + p.message, ['Decline', accept]);
    if (!choice) return;
    if (choice !== accept) return {action:'decline', content:null, _meta:null};
    signal.throwIfAborted();
    if (url) {
      if (!await openExternal(url.href)) return;
      return {action:'accept', content:null, _meta:null};
    }
    const content = Object.create(null);
    for (const [key, field] of Object.entries(p.requestedSchema.properties)) {
      const label = title + ' · ' + (field.title || key);
      if (!p.requestedSchema.required?.includes(key)) {
        const choice = await pick(label, ['Skip','Include']);
        if (!choice) return;
        if (choice === 'Skip') continue;
      }
      const multi = field.type === 'array';
      const spec = multi ? field.items : field;
      const choices = spec.enum ?? (spec.oneOf ?? spec.anyOf)?.map(o => o.const);
      let value;
      if (choices) {
        value = await pick(label, choices, multi);
        if (multi && value && (value.length < field.minItems || value.length > field.maxItems)) return;
      } else if (field.type === 'boolean') {
        const answer = await pick(label, ['False','True']);
        if (answer) value = answer === 'True';
      } else if (['number','integer','string'].includes(field.type)) {
        const numeric = field.type !== 'string';
        const answer = await input(label, field.description || key, false, text => {
          if (numeric && (!text.trim() || !Number.isFinite(+text) || +text < field.minimum || +text > field.maximum ||
            (field.type === 'integer' && !Number.isInteger(+text)))) return 'Enter a valid ' + field.type;
          if (field.format === 'email' && !/^[^@\s]+@[^@\s]+$/.test(text)) return 'Enter an email address';
          if (field.format === 'uri') {
            try { new URL(text); } catch { return 'Enter an absolute URI'; }
          }
          if (field.format === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)))) return 'Enter a date as YYYY-MM-DD';
          if (field.format === 'date-time' && (!text.includes('T') || !Number.isFinite(Date.parse(text)))) return 'Enter an ISO date and time';
          if (!numeric && (text.length < field.minLength || text.length > field.maxLength)) return 'Check the length';
        });
        if (answer !== undefined) value = numeric ? Number(answer) : answer;
      } else throw Error('Unsupported MCP field');
      if (value === undefined) return;
      content[key] = value;
    }
    if (await pick(title, ['Cancel','Submit answers']) !== 'Submit answers') return;
    return {action:'accept', content, _meta:null};
  }
  if (method === 'item/commandExecution/requestApproval' && !p.command && !item?.command && !p.networkApprovalContext) return;
  if (method === permission && !p.permissions) return;
  const details = [p.reason, p.cwd ?? item?.cwd, p.command ?? item?.command,
    p.networkApprovalContext && JSON.stringify(p.networkApprovalContext), p.grantRoot,
    item?.changes?.map(c => [c.kind.type,c.path,c.kind.move_path].filter(Boolean).join(' ')).join('\n'),
    p.permissions && JSON.stringify(p.permissions)].filter(Boolean).join('\n');
  if (!details) return;
  const grant = method === permission ? 'Allow for this turn' : 'Allow once';
  /** @type {{label:string, decision:string, advanced?:boolean, detail?:string, rule?:string}[]} */
  const options = [{label:'Decline', decision:'decline'}, {label:grant, decision:'accept'}]
    .filter(o => !p.availableDecisions || p.availableDecisions.includes(o.decision));
  let decision;
  const persistent = new Map();
  if (present) {
    const network = p.networkApprovalContext;
    const command = method === 'item/commandExecution/requestApproval';
    if (!p.availableDecisions || p.availableDecisions.includes('acceptForSession')) {
      options.push({label:'Allow for this session',decision:'acceptForSession',
        detail:'Remember this approval until the Codex session ends.'});
    }
    if (command && !network) {
      const prefix = p.availableDecisions
        ? p.availableDecisions.find(value => value?.acceptWithExecpolicyAmendment)?.acceptWithExecpolicyAmendment?.execpolicy_amendment
        : p.proposedExecpolicyAmendment;
      if (Array.isArray(prefix) && prefix.length && prefix.every(value => typeof value === 'string') && prefix[0]) {
        persistent.set('persistCommand',{acceptWithExecpolicyAmendment:{execpolicy_amendment:prefix}});
        options.push({label:'Always allow this command pattern',decision:'persistCommand',advanced:true,
          detail:'Saves this command prefix in Codex for future sessions.',rule:prefix.map(value => JSON.stringify(value)).join(' ')});
      }
    }
    if (command && network?.host) {
      const proposed = p.availableDecisions
        ? p.availableDecisions.map(value => value?.applyNetworkPolicyAmendment?.network_policy_amendment)
        : p.proposedNetworkPolicyAmendments ?? [];
      const rule = proposed.find(value => value?.host === network.host && value?.action === 'allow');
      if (rule) {
        persistent.set('persistNetwork',{applyNetworkPolicyAmendment:{network_policy_amendment:{host:rule.host,action:'allow'}}});
        options.push({label:'Always allow this network destination',decision:'persistNetwork',advanced:true,
          detail:'Saves this destination in Codex for future sessions.',rule:rule.host});
      }
    }
    const title = network ? 'Allow network access?' : method === permission ? 'Grant extra permissions?'
      : method === 'item/fileChange/requestApproval' ? 'Allow file changes?' : 'Allow this command?';
    const sections = [
      {label:'Reason', text:p.reason},
      {label:'Destination', text:network && [network.host, network.protocol].filter(Boolean).join(' · ')},
      {label:'Command', text:p.command ?? item?.command, code:true},
      {label:'Working directory', text:p.cwd ?? item?.cwd, code:true},
      {label:'Files', text:item?.changes?.map(c => [c.kind.type,c.path,c.kind.move_path].filter(Boolean).join(' ')).join('\n'), code:true},
      {label:'Session access root', text:p.grantRoot, code:true},
      {label:'Requested permissions', text:JSON.stringify(p.permissions ?? p.additionalPermissions, null, 2), code:true},
    ].filter(section => section.text);
    const response = await present({kind:'approval', title, sections, options},signal);
    decision = options.find(option => option.decision === response?.decision)?.decision;
  } else {
    if (!await confirmDetails?.(details)) return;
    const choice = await pick('Codex · ' + method, options.map(o => ({...o, detail:details})));
    decision = choice?.decision;
  }
  if (method !== permission) return {decision:persistent.get(decision) ?? decision ?? 'cancel'};
  if (decision === 'accept' || decision === 'acceptForSession') return {permissions:Object.fromEntries(
    Object.entries(p.permissions).filter(([k,v]) => ['fileSystem','network'].includes(k) && v)),
  scope:decision === 'acceptForSession' ? 'session' : 'turn'};
}
module.exports = {RequestCoordinator, promptRequest, reviewRequest, supported};
