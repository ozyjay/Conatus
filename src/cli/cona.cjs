const { join } = require('node:path');
const { stdout } = require('node:process');
const { parseArgs } = require('node:util');
const { asError } = require('../errors.cjs');
const { sessionKey, hostKey } = require('../providers/chatgpt-auth.cjs');
const { adoptRegistration, registrationFrom } = require('../providers/chatgpt-registration.cjs');
const { write } = require('./terminal.cjs');
const { stateRoot, openStorage } = require('./storage.cjs');

const help = `Cona CLI

  npm run --silent cona -- check-prompts [--mode guide|work] [--target MODEL] [--level EFFORT]
      [--checker rules|apple|ollama] [--ollama-model TAG]
      Assess matching drafts from the Conatus prompt bank. Default checker: local rules.

  npm run cona -- use-chatgpt-registration --state-dir OLD_DIR
`;

async function main(args) {
  const [command, ...rest] = args;
  if (!command || command === '--help' || command === 'help') {
    stdout.write(help);
    return 0;
  }
  if (command === 'check-prompts') {
    const {values} = parseArgs({args:rest, options:{
      checker:{type:'string'}, mode:{type:'string'}, target:{type:'string'}, level:{type:'string'},
      'ollama-model':{type:'string'}, help:{type:'boolean'},
    }});
    if (values.help) stdout.write(help);
    else {
      const {checkPromptBank} = await import('../assessment/prompt-bank.mjs');
      const report = await checkPromptBank({...values, ollamaModel:values['ollama-model']});
      stdout.write(JSON.stringify(report, null, 2) + '\n');
    }
    return 0;
  }
  if (command !== 'use-chatgpt-registration') throw Error('Unknown command. Run cona --help.');
  const { values } = parseArgs({
    args:rest, options:{'state-dir':{type:'string'},help:{type:'boolean'}},
  });
  if (values.help) {
    stdout.write(help);
    return 0;
  }
  if (typeof values['state-dir'] !== 'string' || !values['state-dir'])
    throw Error('Provide the previously used --state-dir.');
  const storage = openStorage(join(stateRoot(values['state-dir']),'guide-registration'));
  const registration = registrationFrom(storage.get(hostKey),storage.get(sessionKey));
  if (!registration) throw Error('No Conatus ChatGPT registration was found in that state directory.');
  if (!await adoptRegistration(registration)) throw Error('This machine already has a different Conatus ChatGPT registration.');
  write('Using an existing Conatus ChatGPT registration for CLI and VS Code.');
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then(code => {
  process.exitCode = code;
}).catch(error => {
  write(asError(error).message);
  process.exitCode = 1;
});

module.exports = { main };
