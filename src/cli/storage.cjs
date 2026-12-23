const { lstatSync, readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');
const { errorCode } = require('../errors.cjs');

function stateRoot(directory) {
  return resolve(directory ?? join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'conatus'));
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
  };
}

module.exports = { stateRoot, openStorage };
