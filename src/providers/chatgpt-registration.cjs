const { randomUUID } = require('node:crypto');
const { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { errorCode } = require('../errors.cjs');
const { ChatGptAuth, withChatGptCredentials, sessionKey, hostKey } = require('./chatgpt-auth.cjs');

const registrationDirectory = () => join(homedir(), '.local', 'state', 'conatus', 'chatgpt-registration');

function readRegistration(directory) {
  const file = join(directory, 'registration.json');
  try {
    const folder = lstatSync(directory);
    const info = lstatSync(file);
    if (!folder.isDirectory() || !info.isFile() || (process.platform !== 'win32' &&
        (folder.mode & 0o077 || info.mode & 0o077)))
      throw Error('Use a private directory and file for the Conatus ChatGPT registration.');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (!validHost(saved?.hostId) || (saved.clientId !== undefined && !validClient(saved.clientId)) ||
        (saved.subject !== undefined && (typeof saved.subject !== 'string' || !saved.subject)))
      throw Error('The saved Conatus ChatGPT registration is invalid.');
    return saved;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

const validHost = value => typeof value === 'string' && value.startsWith('urn:') && value.length > 4;
const validClient = value => typeof value === 'string' && /^oaiapp_[\w-]+$/.test(value);

/** @param {{hostId:string,clientId?:string,subject?:string}} registration */
function writeRegistration(directory, registration) {
  const {hostId,clientId,subject} = registration;
  const folder = lstatSync(directory);
  if (!folder.isDirectory() || (process.platform !== 'win32' && folder.mode & 0o077))
    throw Error('Use a private directory for the Conatus ChatGPT registration.');
  const temp = join(directory, randomUUID() + '.tmp');
  try {
    writeFileSync(temp, JSON.stringify({hostId,clientId,subject}), {flag:'wx',mode:0o600});
    renameSync(temp, join(directory, 'registration.json'));
  } finally { rmSync(temp, {force:true}); }
}

function registrationFrom(hostId, stored) {
  const profile = stored && JSON.parse(stored);
  if (!validHost(hostId) || !validClient(profile?.clientId)) return undefined;
  const subject = typeof profile.subject === 'string' && profile.subject ? profile.subject : undefined;
  return {hostId,clientId:profile.clientId,subject};
}

/** @param {{hostId:string,clientId:string,subject?:string}|undefined} registration */
async function adoptRegistration(registration, directory = registrationDirectory()) {
  if (!registration) return false;
  return withChatGptCredentials(directory, () => {
    const saved = readRegistration(directory);
    if (saved?.clientId) return saved.clientId === registration.clientId && saved.hostId === registration.hostId;
    writeRegistration(directory, registration);
    return true;
  });
}

/**
 * @param {{secrets?:import('vscode').SecretStorage, storagePath?:string, legacyRegistration?:()=>ReturnType<typeof registrationFrom>,
 *   allowRegistration?:boolean, openExternal?:(url:string)=>PromiseLike<boolean>}} options
 */
function sharedChatGptAuth({secrets, storagePath = registrationDirectory(), legacyRegistration, allowRegistration, openExternal}) {
  let current;
  const prepare = async () => {
    if (readRegistration(storagePath)?.clientId) return;
    const legacy = legacyRegistration?.() ?? (secrets && registrationFrom(await secrets.get(hostKey), await secrets.get(sessionKey)));
    if (legacy) await adoptRegistration(legacy, storagePath);
  };
  return new ChatGptAuth({storagePath, prepare, allowRegistration, openExternal, secrets:{
    async get(key) {
      const saved = readRegistration(storagePath);
      if (key === hostKey) return saved?.hostId;
      if (!saved?.clientId) return undefined;
      const stored = secrets ? await secrets.get(sessionKey) : current;
      const profile = stored && JSON.parse(stored);
      if (profile?.clientId === saved.clientId && (!saved.subject || profile.subject === saved.subject)) return stored;
      const {clientId,subject} = saved;
      return JSON.stringify({clientId,subject});
    },
    async store(key, value) {
      const saved = readRegistration(storagePath);
      if (key === hostKey) return writeRegistration(storagePath, {...saved,hostId:value});
      const registration = registrationFrom(saved?.hostId, value);
      if (!registration || (saved?.clientId && saved.clientId !== registration.clientId))
        throw Error('The Conatus ChatGPT registration changed. Connect again.');
      writeRegistration(storagePath, registration);
      if (secrets) await secrets.store(sessionKey, value);
      else current = value;
    },
    onDidChange(listener) { return secrets?.onDidChange(listener) ?? {dispose() {}}; },
  }});
}

module.exports = {sharedChatGptAuth, registrationFrom, adoptRegistration};
