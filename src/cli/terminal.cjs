const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {stdin, stderr} = require('node:process');
const {createInterface} = require('node:readline/promises');
const {Writable} = require('node:stream');
const {reviewRequest} = require('../codex/requests.cjs');

function display(value) {
  // Provider output is data, including terminal control and styling sequences.
  return String(value ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' ');
}

function write(text) {
  stderr.write(display(text) + '\n');
}

async function openExternal(url) {
  const opener = process.platform === 'darwin' ? '/usr/bin/open'
    : process.platform === 'linux' ? 'xdg-open' : undefined;
  if (!opener) return false;
  try {
    await promisify(execFile)(opener,[url]);
    return true;
  } catch { return false; }
}

const isInteractive = (input = stdin, output = stderr) => !!input.isTTY && !!output.isTTY;

function createTerminal(inputStream = stdin, outputStream = stderr) {
  const interactive = isInteractive(inputStream,outputStream);
  const print = text => outputStream.write(display(text) + '\n');
  let secret = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (secret) done();
      else outputStream.write(chunk, encoding, done);
    },
  });
  const terminal = interactive ? createInterface({input:inputStream,output,terminal:true,historySize:0}) : undefined;
  const ask = async (message, signal) => {
    if (!terminal || signal.aborted) return;
    try { return await terminal.question(display(message),{signal}); }
    catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) return;
      throw error;
    }
  };
  const confirm = async (message, signal) => /^(?:y|yes)$/i.test((await ask(message,signal))?.trim() ?? '');
  return {
    interactive,
    confirm,
    onInterrupt: handler => terminal?.on('SIGINT',handler),
    close: () => terminal?.close(),
    approve(method, params, item, signal) {
      if (!terminal) return;
      return reviewRequest({
        async pick(title, options, multiple = false) {
          print(title);
          options.forEach((option, index) => print((index + 1) + '  ' + (option?.label ?? option) +
            (option?.detail ? '\n   ' + option.detail : '')));
          const answer = await ask(multiple ? 'Choose numbers separated by commas, or Enter to cancel: '
            : 'Choose a number, or Enter to cancel: ', signal);
          const values = answer?.trim().split(/\s*,\s*/);
          if (!values?.every(value => /^[1-9]\d*$/.test(value))) return;
          const indices = [...new Set(values.map(Number))];
          if ((!multiple && indices.length !== 1) || indices.some(index => index > options.length)) return;
          return multiple ? indices.map(index => options[index - 1]) : options[indices[0] - 1];
        },
        async input(title, text, password, validate) {
          print(title);
          for (;;) {
            if (password) outputStream.write(display(text) + ' ');
            secret = password;
            let value;
            try { value = await ask(password ? '' : text + ' ',signal); }
            finally {
              secret = false;
              if (password) outputStream.write('\n');
            }
            if (value === undefined) return;
            const issue = validate?.(value);
            if (!issue) return value;
            print(issue);
          }
        },
        async confirmDetails(details) {
          print(details);
          return confirm('Review this Codex request? [y/N] ',signal);
        },
        openExternal,
      },method,params,item,signal);
    },
  };
}

module.exports = {createTerminal, isInteractive, openExternal, write};
