const { createHash, randomUUID } = require('node:crypto');
const { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');
const { errorCode } = require('../errors.cjs');

function stateRoot(directory) {
  return resolve(directory ?? join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'conatus'));
}

function goalStateDirectory(root, workspace, goal) {
  return join(root, 'goals', createHash('sha256').update(JSON.stringify([workspace, goal])).digest('hex'));
}

function prepareState(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const info = lstatSync(directory);
  if (!info.isDirectory() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
    throw Error('Use a private Cona state directory with permissions 0700.');
  }
}

function openStorage(directory) {
  const file = join(directory, 'state.json');

  function read() {
    try {
      const info = lstatSync(file);
      if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
        throw Error('Use a regular, private Cona state file.');
      }
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid Cona state.');
      return value;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return {};
      throw error;
    }
  }

  return {
    get(key, fallback = /** @type {any} */ (undefined)) { return read()[key] ?? fallback; },
    async update(key, value) {
      const current = read();
      const temp = join(directory, randomUUID() + '.tmp');
      try {
        writeFileSync(temp, JSON.stringify({ ...current, [key]: value }), { flag: 'wx', mode: 0o600 });
        renameSync(temp, file);
      } finally {
        rmSync(temp, { force: true });
      }
    },
  };
}

module.exports = { stateRoot, goalStateDirectory, prepareState, openStorage };
