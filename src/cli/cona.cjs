const { realpathSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { stdin, stdout, stderr } = require('node:process');
const { createInterface } = require('node:readline/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { lock } = require('proper-lockfile');
const { asError } = require('../errors.cjs');
const { ProjectPlans } = require('../workflow/project-plans.cjs');
const { planBenchmark } = require('../usage/plan-benchmark.cjs');
const { validBudget } = require('../workflow/work-allocation.cjs');
const { guideProvider } = require('./guide.cjs');
const { createPlanServices } = require('./services.cjs');
const { stateRoot, planStateDirectory, prepareState, openStorage } = require('./storage.cjs');

const help = `Cona · run a saved Conatus milestone plan

  npm run cona -- plans [--workspace DIR]
  npm run cona -- run PLAN.md [--workspace DIR] (--chatgpt | --ollama TAG)
      [--guide-model ID] [--guide-effort LEVEL] [--work-model ID] [--work-effort LEVEL]
      [--workspace-reads] [--run-until-complete] [--adapt-work-effort] [--codex-path FILE] [--state-dir DIR]
      [--allocation-tokens N --allocation-minutes N --allocation-tools N --allocation-max-effort LEVEL]
  npm run --silent cona -- benchmark PLAN.md [--workspace DIR] [--state-dir DIR]

Guide web search and repository skill reads are off. Workspace reads are opt-in.
Run until complete grants approval for verified milestone continuation in this process.
Otherwise each dispatch needs an interactive confirmation. With run until complete,
adapt Work effort uses local rules for later milestones after verified progress.
Provide all four allocation limits to require observed usage and pause at request boundaries.
Codex keeps its own sandbox and approval policy. CLI state is separate from the VS Code sidebar.
`;

const common = { workspace: { type: 'string' } };
const stateOptions = { ...common, 'state-dir': { type: 'string' } };
const commands = {
  plans: common,
  benchmark: stateOptions,
  run: {
    ...stateOptions,
    chatgpt: { type: 'boolean' },
    ollama: { type: 'string' },
    'guide-model': { type: 'string' },
    'guide-effort': { type: 'string' },
    'work-model': { type: 'string' },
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
 * help?:boolean, workspace?:string, 'state-dir'?:string, chatgpt?:boolean, ollama?:string,
 * 'guide-model'?:string, 'guide-effort'?:string, 'work-model'?:string, 'work-effort'?:string,
 * 'workspace-reads'?:boolean, 'run-until-complete'?:boolean, 'adapt-work-effort'?:boolean, 'codex-path'?:string
 * 'allocation-tokens'?:string, 'allocation-minutes'?:string, 'allocation-tools'?:string, 'allocation-max-effort'?:string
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
  if (positionals.length !== (command === 'plans' ? 0 : 1)) throw Error('Provide one plan filename under docs/plans.');
  const workspace = realpathSync(values.workspace ?? process.cwd());
  if (!statSync(workspace).isDirectory()) throw Error('Choose a local workspace folder.');
  if (command === 'run' && (!!values.chatgpt === !!values.ollama)) throw Error('Choose exactly one of --chatgpt and --ollama TAG.');
  if (values.ollama && values['guide-model']) throw Error('The Ollama tag selects the local Guide model.');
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
  return {
    command, workspace, plan: positionals[0], root: stateRoot(values['state-dir']), ollama: values.ollama,
    guideModel: values['guide-model'], guideEffort: values['guide-effort'], workModel: values['work-model'],
    workEffort: values['work-effort'], workspaceReads: values['workspace-reads'] === true,
    runUntilComplete: values['run-until-complete'] === true, adaptiveWork: values['adapt-work-effort'] === true,
    codexPath: values['codex-path'], workBudget,
  };
}

function display(value) {
  // Model replies, paths and tool requests can contain terminal control sequences.
  return String(value ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' ');
}

function write(text) {
  stderr.write(display(text) + '\n');
}

function effort(model, requested, role) {
  const value = requested ?? model.defaultEffort;
  if (!(model.efforts.length ? model.efforts.includes(value) : value === '')) {
    throw Error(role + ' effort is unavailable for the selected model. Available: ' + (model.efforts.join(', ') || 'default'));
  }
  return value;
}

async function approveRequest(prompt, method, request, item, signal) {
  if (!['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(method)) {
    write('Codex requested ' + method + '. This terminal cannot grant it.');
    return;
  }
  const details = [request.reason, request.cwd ?? item?.cwd, request.command ?? item?.command,
    request.networkApprovalContext && JSON.stringify(request.networkApprovalContext),
    request.grantRoot, item?.changes?.map(change => change.path).join('\n')].filter(Boolean).join('\n');
  if (!details) return;
  write('Codex approval · ' + method + '\n' + details);
  return { decision: await prompt('Approve this request once? [y/N] ', signal) ? 'accept' : 'decline' };
}

async function waitForDecision(services, signal) {
  while (services.chat.active || services.codex.active ||
      !['paused', 'approval', 'complete'].includes(services.workflow.state?.stage)) {
    await delay(50, undefined, { signal });
  }
}

async function runMilestones(config, services, doc, prompt, signal) {
  const { workflow, application, chat, codex, tasks, handover } = services;
  const workEffort = effort(codex.model, config.workEffort, 'Work');
  const guideEffort = effort(chat.connection.chatModel, config.guideEffort, 'Guide');
  write('Work · ' + codex.model.id + ' · ' + (workEffort || 'default') + ' · Codex ' + services.resolver.selected.version +
    (config.adaptiveWork ? ' · adapt later Work effort' : ''));
  write('Guide · ' + chat.connection.chatModel.id + ' · ' + (guideEffort || 'default') +
    (config.workspaceReads ? ' · workspace reads enabled' : ''));
  if (config.workBudget) {
    const {tokens,minutes,tools,maxEffort} = config.workBudget;
    write('Allocation limits · ' + tokens + ' tokens · ' + minutes + ' minutes · ' + tools + ' recorded tool activities · ' + maxEffort + ' effort');
  }
  const automation = () => {
    workflow.reconcile();
    const state = workflow.state;
    const current = state ? services.plans.check(state.project) : services.plans.check(doc.project);
    return { goal: current.goal, plan: { pending: current.plan.pending, notes: current.plan.notes },
      planTask: state?.task, version: workflow.version, effort: guideEffort, adaptive: false,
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
    if (!config.runUntilComplete && !await prompt('Resume Guide review for this plan? [y/N] ', signal)) return 2;
    workflow.handle({ action: 'resume', id: state.id, config: automation() });
    await waitForDecision(services, signal);
  } else {
    workflow.offer(doc.project);
  }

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
    const draft = entry.instructions ?? entry.reply;
    // Prepare the same reviewed handover as the sidebar, then bind approval to it.
    application.review(index);
    const selection = handover.preview;
    const target = selection.options[0];
    if (target.replace) throw Error('The Work destination requires a conversation link replacement.');
    tasks.prepare({ token: selection.token, destination: target.value, indices: [index], format: 'original' });
    write('Milestone · ' + (state?.plan?.pending[0] ?? doc.plan.pending[0]));
    write(draft);
    // Verified automatic continuations go through WorkflowApplication. An
    // approval stage here is a fresh proposal or a correction, even when the
    // original dispatch had run-until-complete consent.
    const needsApproval = !config.runUntilComplete || state?.stage === 'approval';
    if (needsApproval && !await prompt('Dispatch this milestone to Work? [y/N] ', signal)) {
      handover.clear();
      write('Review the proposal and approve its dispatch in an interactive terminal.');
      return 2;
    }
    signal.throwIfAborted();
    await application.run({ id: tasks.preview.id, draft, effort: workEffort, guidance: false,
      share: true, automation: automation() });
    await waitForDecision(services, signal);
  }
}

async function run(config, storage, directory, doc) {
  if (!doc.plan.pending.length) { write('Plan complete.'); return 0; }
  if (!config.runUntilComplete && (!stdin.isTTY || !stderr.isTTY)) {
    throw Error('Use an interactive terminal or explicitly select --run-until-complete.');
  }

  prepareState(directory);
  const release = await lock(directory);
  const terminal = stdin.isTTY && stderr.isTTY ? createInterface({ input: stdin, output: stderr }) : undefined;
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  const prompt = async (message, signal) => !!terminal &&
    /^(?:y|yes)$/i.test((await terminal.question(message, { signal })).trim());
  process.on('SIGINT', interrupt);
  terminal?.on('SIGINT', interrupt);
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
      storage, connection: guide.connection, warn: write,
      approve: (...args) => approveRequest(prompt, ...args),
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
    await storage.update('cli.guideProvider', provider);
    // Initial checkpoint recovery can finish in parallel with runtime discovery.
    await services.tasks.localRecovery;
    const current = services.plans.read(doc.project.name);
    return await runMilestones(config, services, current, prompt, controller.signal);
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
      terminal?.close();
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', interrupt);
      await release();
    }
  }
}

async function main(args) {
  const config = options(args);
  if (!config) { stdout.write(help); return 0; }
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
