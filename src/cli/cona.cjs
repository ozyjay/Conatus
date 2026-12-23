const { randomUUID } = require('node:crypto');
const { realpathSync, statSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { stdout } = require('node:process');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { lock } = require('proper-lockfile');
const { asError } = require('../errors.cjs');
const { guideProvider, legacyChatGptRegistration } = require('./guide.cjs');
const { adoptRegistration } = require('../providers/chatgpt-registration.cjs');
const { createGoalServices } = require('./services.cjs');
const { createTerminal, write } = require('./terminal.cjs');
const { checkWork } = require('./work-check.cjs');
const { stateRoot, goalStateDirectory, prepareState, openStorage } = require('./storage.cjs');

const help = `Cona · work towards a goal with Guide and Codex

  npm run cona -- use-chatgpt-registration --state-dir OLD_DIR
  npm run cona -- run "Goal" [--workspace DIR] (--chatgpt | --ollama TAG)
      [--register-chatgpt]
      [--guide-model ID] [--guide-effort LEVEL] [--work-model ID] [--work-effort LEVEL]
      [--workspace-reads] [--repository-skills] [--web-search] [--response-length LENGTH]
      [--checker rules|chatgpt|apple|ollama] [--checker-model ID] [--check-work] [--adapt-guide-effort]
      [--work-draft FILE] [--work-brief FILE] [--new-work-thread] [--allow-guidance-edits]
      [--codex-path FILE] [--state-dir DIR]

Each Work run requires interactive approval. Guide reviews shared results against the goal.
Guide research and model-backed Effort Check are opt-in. Use --ollama auto for Qwen profile routing.
Codex keeps its own sandbox and approval policy. CLI state is separate from the VS Code sidebar.
`;

const common = { workspace: { type: 'string' } };
const stateOptions = { ...common, 'state-dir': { type: 'string' } };
const terminalSettings = {
  'repository-skills': {type:'boolean'}, 'web-search': {type:'boolean'}, 'response-length': {type:'string'},
  checker: {type:'string'}, 'checker-model': {type:'string'}, 'check-work': {type:'boolean'},
  'adapt-guide-effort': {type:'boolean'},
  'new-work-thread': {type:'boolean'}, 'work-draft': {type:'string'}, 'work-brief': {type:'string'},
  'allow-guidance-edits': {type:'boolean'},
};
const commands = {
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
    'work-effort': { type: 'string' },
    'workspace-reads': { type: 'boolean' },
    'codex-path': { type: 'string' },
  },
};

/** @typedef {{
 * help?:boolean, workspace?:string, 'state-dir'?:string, chatgpt?:boolean, 'register-chatgpt'?:boolean, ollama?:string,
 * 'guide-model'?:string, 'guide-effort'?:string, 'work-model'?:string, 'work-effort'?:string,
 * 'workspace-reads'?:boolean, 'codex-path'?:string,
 * 'repository-skills'?:boolean, 'web-search'?:boolean, 'response-length'?:string, checker?:string, 'checker-model'?:string,
 * 'check-work'?:boolean, 'adapt-guide-effort'?:boolean,
 * 'new-work-thread'?:boolean, 'work-draft'?:string, 'work-brief'?:string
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
  const goal = positionals[0]?.trim();
  if (positionals.length !== 1 || !goal || goal.length > 4000 || /^\S+\.md$/i.test(goal))
    throw Error('Enter a goal of up to 4,000 characters as a single argument.');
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
  if (values['repository-skills'] && !values['workspace-reads'])
    throw Error('Repository skills require --workspace-reads.');
  return {
    command, workspace, goal, root: stateRoot(values['state-dir']), ollama: values.ollama,
    guideModel: values['guide-model'], guideEffort: values['guide-effort'], workModel: values['work-model'],
    workEffort: values['work-effort'], workspaceReads: values['workspace-reads'] === true,
    codexPath: values['codex-path'],
    checker, checkerModel, responseLength, registerChatgpt:values['register-chatgpt'] === true,
    webSearch:values['web-search'] === true, repositorySkills:values['repository-skills'] === true,
    adaptiveGuide:values['adapt-guide-effort'] === true,
    checkWork:values['check-work'] === true,
    newWorkThread:values['new-work-thread'] === true,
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

async function runGoal(config, services, terminal, checker, signal) {
  const { workflow, application, chat, codex, tasks, handover } = services;
  const guideEffort = effort(chat.connection.chatModel, config.guideEffort, 'Guide');
  write('Work · ' + codex.model.id + ' · ' + (effort(codex.model,config.workEffort,'Work') || 'default') +
    ' · Codex ' + services.resolver.selected.version);
  write('Guide · ' + chat.connection.chatModel.id + ' · ' + (guideEffort || 'default') +
    (chat.access.files ? ' · workspace reads' : '') + (chat.access.skills ? ' · repository skills' : '') +
    (chat.access.web ? ' · web search' : ''));
  const automation = () => {
    workflow.reconcile();
    return {goal:config.goal,version:workflow.version,effort:guideEffort,adaptive:config.adaptiveGuide};
  };

  if (workflow.state) {
    const state = workflow.state;
    if (state.stage === 'complete') { write('Goal complete.'); return 0; }
    if (!workflow.matches(state) || tasks.history.find(state.task)?.state !== 'completed')
      throw Error('The previous Work outcome is unavailable. Inspect its Codex thread before retrying.');
    if (!await terminal.confirm('Resume Guide review for this goal? [y/N] ',signal)) return 2;
    workflow.handle({action:'resume',id:state.id,config:automation()});
    await waitForDecision(services,signal);
  } else if (!chat.entries.length) {
    const draft = config.workDraft ?? config.goal;
    chat.entries.push({id:randomUUID(),startedAt:Date.now(),draft,reply:'Initial Work task.',instructions:draft,proposal:true,status:'completed',
      ...(chat.connection.local && {ollama:chat.connection.local.tag})});
    chat.historyRevision++;
    chat.onSave({entries:chat.entries});
  }

  let first = true;
  for (;;) {
    signal.throwIfAborted();
    const state = workflow.state;
    if (state?.stage === 'complete') {
      write(workflow.lastReview(state)?.reply ?? 'Goal complete.');
      return 0;
    }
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
    tasks.review(index);
    const selection = handover.preview;
    const newThread = first && config.newWorkThread;
    const target = newThread ? selection.options.find(option => option.value === 'new')
      : selection.options[0];
    if (!target || (target.replace && !newThread)) throw Error('The requested Work destination is unavailable.');
    tasks.prepare({token:selection.token,destination:target.value,indices:[index],replace:target.replace && newThread,
      format:brief ? 'brief' : 'original',brief});
    write(draft);
    write('Destination · ' + tasks.preview.destination);
    if (terminal.interactive) write('Context · ' + tasks.preview.attachment.text);
    const choice = {effort:effort(tasks.preview.model,config.workEffort,'Work')};
    if (config.checkWork) Object.assign(choice,await checkWork(services,checker,terminal,draft,signal));
    if (!await terminal.confirm('Dispatch this task to Work? [y/N] ',signal)) {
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

async function run(config, directory, terminal) {
  const controller = new AbortController();
  const interrupt = () => controller.abort();

  let release;
  let guide;
  let services;
  try {
    if (!terminal.interactive) throw Error('Use an interactive terminal to approve Work tasks.');
    prepareState(directory);
    release = await lock(directory);
    const storage = openStorage(directory);
    process.on('SIGINT', interrupt);
    terminal.onInterrupt(interrupt);
    process.on('SIGTERM', interrupt);
    const provider = config.ollama ? 'ollama/' + config.ollama : 'chatgpt';
    const previous = storage.get('cli.guideProvider');
    if (previous && previous !== provider) throw Error('Resume this goal with its original Guide provider.');
    if (!storage.get('usage.local.v1')) await storage.update('usage.local.v1', { rows: [] });
    guide = guideProvider(config, join(config.root, 'guide-registration'));
    await guide.connect(controller.signal);
    let phase;
    services = createGoalServices(config, {
      storage, connection: guide.connection, checker:guide.checker, warn: write,
      approve: terminal.approve,
      notify({ workflow }) {
        if (workflow?.stage !== phase && workflow) {
          phase = workflow.stage;
          write('Automation · ' + phase);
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
    return await runGoal(config, services, terminal, guide.checker, controller.signal);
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
      await release?.();
    }
  }
}

async function main(args, openTerminal = createTerminal) {
  const config = options(args);
  if (!config) { stdout.write(help); return 0; }
  if (config.command === 'use-chatgpt-registration') {
    const registration = legacyChatGptRegistration(join(config.root, 'guide-registration'));
    if (!registration) throw Error('No Conatus ChatGPT registration was found in that state directory.');
    if (!await adoptRegistration(registration)) throw Error('This machine already has a different Conatus ChatGPT registration.');
    write('Using an existing Conatus ChatGPT registration for CLI and VS Code.');
    return 0;
  }
  const directory = goalStateDirectory(config.root, config.workspace, config.goal);
  return run(config,directory,openTerminal());
}

if (require.main === module) main(process.argv.slice(2)).then(code => {
  process.exitCode = code;
}).catch(error => {
  write(asError(error).message);
  process.exitCode = error?.name === 'AbortError' ? 130 : 1;
});

module.exports = { main };
