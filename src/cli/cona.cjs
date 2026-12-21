const { realpathSync, statSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { stdout } = require('node:process');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { lock } = require('proper-lockfile');
const { asError } = require('../errors.cjs');
const { ProjectPlans } = require('../workflow/project-plans.cjs');
const { planBenchmark } = require('../usage/plan-benchmark.cjs');
const { validBudget } = require('../workflow/work-allocation.cjs');
const { guideProvider, legacyChatGptRegistration } = require('./guide.cjs');
const { adoptRegistration } = require('../providers/chatgpt-registration.cjs');
const { createPlanServices } = require('./services.cjs');
const { createTerminal, isInteractive, write } = require('./terminal.cjs');
const { checkWork } = require('./work-check.cjs');
const { stateRoot, planStateDirectory, prepareState, openStorage } = require('./storage.cjs');

const help = `Cona · run a saved Conatus milestone plan

  npm run cona -- plans [--workspace DIR]
  npm run cona -- use-chatgpt-registration --state-dir OLD_DIR
  npm run cona -- run PLAN.md [--workspace DIR] (--chatgpt | --ollama TAG)
      [--register-chatgpt]
      [--guide-model ID] [--guide-effort LEVEL] [--work-model ID] [--work-effort LEVEL]
      [--workspace-reads] [--repository-skills] [--web-search] [--response-length LENGTH]
      [--checker rules|chatgpt|apple|ollama] [--checker-model ID] [--check-work] [--adapt-guide-effort] [--local-review]
      [--work-draft FILE] [--work-brief FILE] [--new-work-thread] [--share-follow-ups] [--allow-guidance-edits]
      [--run-until-complete] [--adapt-work-effort] [--commit-milestones] [--codex-path FILE] [--state-dir DIR]
      [--allocation-tokens N --allocation-minutes N --allocation-tools N --allocation-max-effort LEVEL]
      [--high-work-model ID]
  npm run --silent cona -- benchmark PLAN.md [--workspace DIR] [--state-dir DIR]

Guide research, model-backed Effort Check and local commits are opt-in. Use --ollama auto for Qwen profile routing.
Run until complete grants approval for verified milestone continuation in this process.
Otherwise each dispatch needs an interactive confirmation. With run until complete,
adapt Work effort uses local rules for later milestones after verified progress.
Provide all four allocation limits to require observed usage and pause at request boundaries.
With a High allocation limit, --high-work-model approves a different Codex model for later High turns.
Codex keeps its own sandbox and approval policy. CLI state is separate from the VS Code sidebar.
`;

const common = { workspace: { type: 'string' } };
const stateOptions = { ...common, 'state-dir': { type: 'string' } };
const terminalSettings = {
  'repository-skills': {type:'boolean'}, 'web-search': {type:'boolean'}, 'response-length': {type:'string'},
  checker: {type:'string'}, 'checker-model': {type:'string'}, 'check-work': {type:'boolean'},
  'adapt-guide-effort': {type:'boolean'}, 'local-review': {type:'boolean'}, 'commit-milestones': {type:'boolean'},
  'new-work-thread': {type:'boolean'}, 'share-follow-ups': {type:'boolean'}, 'work-draft': {type:'string'}, 'work-brief': {type:'string'},
  'allow-guidance-edits': {type:'boolean'},
};
const commands = {
  plans: common,
  benchmark: stateOptions,
  'use-chatgpt-registration': { 'state-dir': { type: 'string' } },
  run: {
    ...stateOptions,
    ...terminalSettings,
    chatgpt: { type: 'boolean' },
    'register-chatgpt': { type: 'boolean' },
    ollama: { type: 'string' },
    'guide-model': { type: 'string' },
    'guide-effort': { type: 'string' },
    'work-model': { type: 'string' },
    'high-work-model': { type: 'string' },
    'work-effort': { type: 'string' },
    'workspace-reads': { type: 'boolean' },
    'run-until-complete': { type: 'boolean' },
    'adapt-work-effort': { type: 'boolean' },
    'allocation-tokens': { type: 'string' },
    'allocation-minutes': { type: 'string' },
    'allocation-tools': { type: 'string' },
    'allocation-max-effort': { type: 'string' },
    'codex-path': { type: 'string' },
  },
};

/** @typedef {{
 * help?:boolean, workspace?:string, 'state-dir'?:string, chatgpt?:boolean, 'register-chatgpt'?:boolean, ollama?:string,
 * 'guide-model'?:string, 'guide-effort'?:string, 'work-model'?:string, 'work-effort'?:string,
 * 'workspace-reads'?:boolean, 'run-until-complete'?:boolean, 'adapt-work-effort'?:boolean, 'codex-path'?:string
 * 'allocation-tokens'?:string, 'allocation-minutes'?:string, 'allocation-tools'?:string, 'allocation-max-effort'?:string
 * 'high-work-model'?:string,
 * 'repository-skills'?:boolean, 'web-search'?:boolean, 'response-length'?:string, checker?:string, 'checker-model'?:string,
 * 'check-work'?:boolean, 'adapt-guide-effort'?:boolean, 'local-review'?:boolean, 'commit-milestones'?:boolean,
 * 'new-work-thread'?:boolean, 'share-follow-ups'?:boolean, 'work-draft'?:string, 'work-brief'?:string
 * 'allow-guidance-edits'?:boolean
 * }} CliFlags
 */

function options(args) {
  const [command, ...rest] = args;
  if (!command || command === '--help' || command === 'help') return;
  if (!Object.hasOwn(commands, command)) throw Error('Unknown command. Run cona --help.');
  const parsed = parseArgs({
    args: rest, options: { ...commands[command], help: { type: 'boolean' } }, allowPositionals: true,
  });
  const values = /** @type {CliFlags} */ (parsed.values);
  const { positionals } = parsed;
  if (values.help) return;
  if (command === 'use-chatgpt-registration') {
    if (positionals.length || !values['state-dir']) throw Error('Provide the previously used --state-dir.');
    return {command, root:stateRoot(values['state-dir'])};
  }
  if (positionals.length !== (command === 'plans' ? 0 : 1)) throw Error('Provide one plan filename under docs/plans.');
  const workspace = realpathSync(values.workspace ?? process.cwd());
  if (!statSync(workspace).isDirectory()) throw Error('Choose a local workspace folder.');
  if (command === 'run' && (!!values.chatgpt === !!values.ollama)) throw Error('Choose exactly one of --chatgpt and --ollama TAG.');
  if (values['register-chatgpt'] && !values.chatgpt) throw Error('--register-chatgpt requires --chatgpt.');
  if (values.ollama && values['guide-model']) throw Error('The Ollama tag selects the local Guide model.');
  const checker = values.checker ?? 'rules';
  const checkerModel = values['checker-model'];
  const responseLength = values['response-length'] ?? 'balanced';
  if (!['concise','balanced','detailed'].includes(responseLength)) throw Error('Choose concise, balanced or detailed for Guide.');
  if (!['rules','chatgpt','apple','ollama'].includes(checker) ||
      (checker === 'ollama' && !checkerModel) || (checkerModel && !['chatgpt','ollama'].includes(checker)))
    throw Error('Choose a supported checker and supply its model when required.');
  if (values.ollama && checker === 'chatgpt') throw Error('Choose a local checker with an Ollama Guide.');
  if (values['web-search'] && values.ollama && values.ollama !== 'auto')
    throw Error('Ollama web search requires automatic profile routing.');
  if ((values['repository-skills'] || values['local-review']) && !values['workspace-reads'])
    throw Error('Repository skills and local verification require --workspace-reads.');
  if (values['local-review'] && !['apple','ollama'].includes(checker))
    throw Error('Local verification requires an Apple or Ollama checker.');
  if (values['adapt-work-effort'] && !values['run-until-complete']) {
    throw Error('--adapt-work-effort requires --run-until-complete.');
  }
  let workBudget;
  if (Object.keys(values).some(key => key.startsWith('allocation-'))) {
    workBudget = {tokens:Number(values['allocation-tokens']),minutes:Number(values['allocation-minutes']),
      tools:Number(values['allocation-tools']),maxEffort:values['allocation-max-effort']};
    if (!values['adapt-work-effort'] || !validBudget(workBudget))
      throw Error('Provide all four valid allocation limits with --adapt-work-effort.');
  }
  const highWorkModel = values['high-work-model'];
  if (highWorkModel !== undefined && (!highWorkModel.trim() || !values.chatgpt || workBudget?.maxEffort !== 'high'))
    throw Error('--high-work-model requires ChatGPT and bounded Work allocation with a High effort limit.');
  return {
    command, workspace, plan: positionals[0], root: stateRoot(values['state-dir']), ollama: values.ollama,
    guideModel: values['guide-model'], guideEffort: values['guide-effort'], workModel: values['work-model'],
    workEffort: values['work-effort'], workspaceReads: values['workspace-reads'] === true,
    runUntilComplete: values['run-until-complete'] === true, adaptiveWork: values['adapt-work-effort'] === true,
    codexPath: values['codex-path'], workBudget, highWorkModel,
    checker, checkerModel, responseLength, registerChatgpt:values['register-chatgpt'] === true,
    webSearch:values['web-search'] === true, repositorySkills:values['repository-skills'] === true,
    adaptiveGuide:values['adapt-guide-effort'] === true, localReview:values['local-review'] === true,
    checkWork:values['check-work'] === true, commitMilestones:values['commit-milestones'] === true,
    newWorkThread:values['new-work-thread'] === true, shareFollowUps:values['share-follow-ups'] === true,
    guidance:values['allow-guidance-edits'] === true,
    workDraft:readOverride(values['work-draft']), workBrief:readOverride(values['work-brief']),
  };
}

function readOverride(file) {
  if (file === undefined) return;
  if (!statSync(file).isFile()) throw Error('Choose a regular file for the draft or brief.');
  const text = readFileSync(file,'utf8').trim();
  if (!text) throw Error('The draft or brief is empty.');
  return text;
}

function effort(model, requested, role) {
  const value = requested ?? model.defaultEffort;
  if (!(model.efforts.length ? model.efforts.includes(value) : value === '')) {
    throw Error(role + ' effort is unavailable for the selected model. Available: ' + (model.efforts.join(', ') || 'default'));
  }
  return value;
}

async function waitForDecision(services, signal) {
  while (services.chat.active || services.codex.active ||
      !['paused', 'approval', 'complete'].includes(services.workflow.state?.stage)) {
    await delay(50, undefined, { signal });
  }
}

async function runMilestones(config, services, doc, terminal, checker, signal) {
  const { workflow, application, chat, codex, tasks, handover } = services;
  const guideEffort = effort(chat.connection.chatModel, config.guideEffort, 'Guide');
  write('Work · ' + codex.model.id + ' · ' + (effort(codex.model,config.workEffort,'Work') || 'default') +
    ' · Codex ' + services.resolver.selected.version +
    (config.adaptiveWork ? ' · adapt later Work effort' : ''));
  write('Guide · ' + chat.connection.chatModel.id + ' · ' + (guideEffort || 'default') +
    (chat.access.files ? ' · workspace reads' : '') + (chat.access.skills ? ' · repository skills' : '') +
    (chat.access.web ? ' · web search' : ''));
  if (config.commitMilestones) write('Verified milestone commits · enabled');
  if (config.workBudget) {
    const {tokens,minutes,tools,maxEffort} = config.workBudget;
    write('Allocation limits · ' + tokens + ' tokens · ' + minutes + ' minutes · ' + tools + ' recorded tool activities · ' + maxEffort + ' effort');
  }
  if (config.highWorkModel) write('Approved Work models · ' + codex.model.id + ' initially and below High · ' +
    config.highWorkModel + ' for later High turns');
  const automation = () => {
    workflow.reconcile();
    const state = workflow.state;
    const current = state ? services.plans.check(state.project) : services.plans.check(doc.project);
    return { goal: current.goal, plan: { pending: current.plan.pending, notes: current.plan.notes },
      planTask: state?.task, version: workflow.version, effort: guideEffort, adaptive: config.adaptiveGuide,
      ...(config.localReview && {localReview:true}),
      ...(config.commitMilestones && {commitMilestones:true}),
      ...(config.runUntilComplete && { runUntilComplete: true }),
      ...(config.adaptiveWork && { adaptiveWork: true }),
      ...(config.workBudget && {workBudget:config.workBudget}) };
  };

  if (workflow.state) {
    const state = workflow.state;
    if (state.project?.name !== doc.project.name || state.unavailable || !workflow.matches(state)) {
      throw Error('The saved plan or its linked conversations are unavailable.');
    }
    if (tasks.history.find(state.task)?.state !== 'completed') {
      throw Error('The previous Work outcome is unresolved. Inspect its Codex thread before retrying.');
    }
    const followUps = config.shareFollowUps ? workflow.snapshot().followUps : [];
    if (followUps.length) write(followUps.join('\n\n'));
    if (!config.runUntilComplete && !await terminal.confirm('Resume Guide review for this plan? [y/N] ', signal)) return 2;
    workflow.handle({ action: 'resume', id: state.id,
      config: {...automation(), ...(followUps.length && {followUps})} });
    await waitForDecision(services, signal);
  } else {
    workflow.offer(doc.project);
  }

  let first = true;
  for (;;) {
    signal.throwIfAborted();
    const state = workflow.state;
    if (state?.stage === 'complete') return 0;
    if (state?.stage === 'paused') {
      const review = workflow.lastReview(state);
      if (state.reason) write(state.reason);
      if (review?.decision && review.reply !== state.reason) write(review.reply);
      const work = codex.entries.find(entry => entry.taskId === state.task);
      if (work?.error) write('Work · ' + work.error);
      return 2;
    }
    const index = chat.entries.length - 1;
    const entry = chat.entries[index];
    if (!entry?.proposal || entry.dismissed) throw Error('No current Guide proposal is available.');
    const draft = (first ? config.workDraft : undefined) ?? entry.instructions ?? entry.reply;
    const brief = first ? config.workBrief : undefined;
    // Prepare the same reviewed handover as the sidebar, then bind approval to it.
    application.review(index);
    const selection = handover.preview;
    const newThread = first && config.newWorkThread;
    const target = newThread ? selection.options.find(option => option.value === (state ? 'checkpoint' : 'new'))
      : selection.options[0];
    if (!target || (target.replace && !newThread)) throw Error('The requested Work destination is unavailable.');
    tasks.prepare({token:selection.token,destination:target.value,indices:[index],replace:!!newThread,
      format:brief ? 'brief' : 'original',brief});
    const milestone = state?.plan?.pending[0] ?? doc.plan.pending[0];
    write('Milestone · ' + milestone);
    write(draft);
    write('Destination · ' + tasks.preview.destination);
    if (terminal.interactive) write('Context · ' + tasks.preview.attachment.text);
    const choice = {effort:effort(tasks.preview.model,config.workEffort,'Work')};
    if (config.checkWork) Object.assign(choice,await checkWork(services,checker,terminal,draft,milestone,signal));
    const suggested = entry.decision === 'correct' && entry.correctionPair;
    if (suggested && workflow.correctionOptions?.().some(({model,effort}) =>
        model === suggested.model && effort === suggested.effort)) {
      write('Guide suggests ' + suggested.model + ' · ' + suggested.effort + '\n' + suggested.reason);
      if (await terminal.confirm('Use the suggested Work settings for this correction? [y/N] ',signal))
        Object.assign(choice,{modelId:suggested.model,effort:suggested.effort,
          recommendation:suggested.effort,applied:true,checkId:undefined});
    }
    // Verified automatic continuations go through WorkflowApplication. An
    // approval stage here is a fresh proposal or a correction, even when the
    // original dispatch had run-until-complete consent.
    const needsApproval = !config.runUntilComplete || state?.stage === 'approval';
    if (needsApproval && !await terminal.confirm('Dispatch this milestone to Work? [y/N] ', signal)) {
      handover.clear();
      write('Review the proposal and approve its dispatch in an interactive terminal.');
      return 2;
    }
    signal.throwIfAborted();
    await application.run({ id: tasks.preview.id, draft, ...choice, guidance: first && config.guidance,
      share: true, automation: automation() });
    first = false;
    await waitForDecision(services, signal);
  }
}

async function run(config, storage, directory, doc) {
  if (!doc.plan.pending.length) { write('Plan complete.'); return 0; }
  if (!config.runUntilComplete && !isInteractive())
    throw Error('Use an interactive terminal or explicitly select --run-until-complete.');
  prepareState(directory);
  const release = await lock(directory);
  const terminal = createTerminal();
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on('SIGINT', interrupt);
  terminal.onInterrupt(interrupt);
  process.on('SIGTERM', interrupt);

  let guide;
  let services;
  try {
    const provider = config.ollama ? 'ollama/' + config.ollama : 'chatgpt';
    const previous = storage.get('cli.guideProvider');
    if (previous && previous !== provider) throw Error('Resume this plan with its original Guide provider.');
    if (!storage.get('usage.local.v1')) await storage.update('usage.local.v1', { rows: [] });
    guide = guideProvider(config, join(config.root, 'guide-registration'));
    await guide.connect(controller.signal);
    let phase;
    services = createPlanServices(config, {
      storage, connection: guide.connection, checker:guide.checker, warn: write,
      approve: terminal.approve,
      notify({ workflow }) {
        if (workflow?.stage !== phase && workflow) {
          phase = workflow.stage;
          write('Plan · ' + (workflow.plan?.completed.length ?? 0) + ' verified · ' + phase);
        }
      },
    });
    const { codex } = services;
    await codex.connect();
    controller.signal.throwIfAborted();
    if (!codex.model || codex.needsLogin) throw Error(codex.error || 'Sign in to the Codex CLI before running Work.');
    if (config.workModel && config.workModel !== codex.model.id) throw Error('Codex could not select the requested Work model.');
    if (config.highWorkModel && (config.highWorkModel === codex.model.id ||
        !codex.draftModels().some(model => model.id === config.highWorkModel && model.efforts.includes('high'))))
      throw Error('Choose a different available Codex model that supports High effort.');
    await storage.update('cli.guideProvider', provider);
    // Initial checkpoint recovery can finish in parallel with runtime discovery.
    await services.tasks.localRecovery;
    const current = services.plans.read(doc.project.name);
    return await runMilestones(config, services, current, terminal, guide.checker, controller.signal);
  } finally {
    try {
      if (controller.signal.aborted && services) {
        services.workflow.pause('Interrupted in Cona.');
        await services.codex.stop();
      }
      services?.codex.dispose();
      guide?.close();
      await services?.flush();
    } finally {
      terminal.close();
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', interrupt);
      await release();
    }
  }
}

async function main(args) {
  const config = options(args);
  if (!config) { stdout.write(help); return 0; }
  if (config.command === 'use-chatgpt-registration') {
    const registration = legacyChatGptRegistration(join(config.root, 'guide-registration'));
    if (!registration) throw Error('No Conatus ChatGPT registration was found in that state directory.');
    if (!await adoptRegistration(registration)) throw Error('This machine already has a different Conatus ChatGPT registration.');
    write('Using an existing Conatus ChatGPT registration for CLI and VS Code.');
    return 0;
  }
  const plans = new ProjectPlans(() => config.workspace);
  if (config.command === 'plans') {
    for (const name of plans.list(false)) stdout.write(name + '\n');
    return 0;
  }
  const doc = plans.read(config.plan);
  const directory = planStateDirectory(config.root, config.workspace, doc.project.name);
  const storage = openStorage(directory);
  if (config.command === 'benchmark') {
    const { report } = planBenchmark(doc, storage.get('usage.local.v1', { rows: [] }).rows);
    stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }
  return run(config, storage, directory, doc);
}

if (require.main === module) main(process.argv.slice(2)).then(code => {
  process.exitCode = code;
}).catch(error => {
  write(asError(error).message);
  process.exitCode = error?.name === 'AbortError' ? 130 : 1;
});

module.exports = { main };
