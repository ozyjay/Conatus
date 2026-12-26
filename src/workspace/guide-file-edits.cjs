const fs = require('node:fs/promises');
const {constants, realpathSync} = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const maxBytes = 1024 * 1024;
const blocked = 'Guide can only change regular UTF-8 files up to 1 MiB in the trusted workspace.';
class GuideFileEditError extends Error {}

async function snapshot(target) {
  const stat = await fs.lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || await fs.realpath(target) !== target) {
    throw new GuideFileEditError(blocked);
  }
  const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1) throw new GuideFileEditError(blocked);
    const {buffer, bytesRead} = await handle.read(Buffer.alloc(stat.size + 1), 0, stat.size + 1, 0);
    const current = await handle.stat();
    const data = buffer.subarray(0, bytesRead);
    if (bytesRead !== stat.size || opened.mtimeMs !== current.mtimeMs || data.includes(0)) throw new GuideFileEditError(blocked);
    return {stat:current, text:new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(data)};
  } finally {
    await handle.close();
  }
}

function replacement(before, oldText, newText) {
  if (typeof oldText !== 'string' || typeof newText !== 'string') throw new GuideFileEditError('Both text arguments are required.');
  const lineEndings = text => before.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;
  const old = lineEndings(oldText);
  const index = before.indexOf(old);
  if (index < 0 || (old ? before.indexOf(old, index + 1) !== -1 : before !== '')) {
    throw new GuideFileEditError('The text to replace must match exactly once. Read the file and try again.');
  }
  return before.slice(0, index) + lineEndings(newText) + before.slice(index + old.length);
}

function createGuideFileEdits(vscode, context) {
  const previews = new Map();
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('conatus-file-preview', {
    provideTextDocumentContent: uri => previews.get(uri.toString()) ?? '',
  }));

  function checkEditor(target) {
    const dirty = vscode.workspace.textDocuments.some(document => {
      if (document.uri.scheme !== 'file' || !document.isDirty) return false;
      if (document.uri.fsPath === target) return true;
      try { return realpathSync.native(document.uri.fsPath) === target; }
      catch { return false; }
    });
    if (dirty) {
      throw new GuideFileEditError('Save or discard the unsaved editor changes before asking Guide to change this file.');
    }
  }

  async function review(name, target, before, after, signal) {
    const id = randomUUID();
    const preview = side => vscode.Uri.from({
      scheme:'conatus-file-preview', path:'/' + id + '/' + side + '/' + path.basename(target),
    });
    const left = preview('before'), right = preview('after');
    const action = name === 'delete' ? 'Move to Trash' : 'Apply edit';
    const choice = {label:action, detail:target};
    const cancellation = new vscode.CancellationTokenSource();
    const abort = () => cancellation.cancel();
    signal.addEventListener('abort', abort, {once:true});
    try {
      signal.throwIfAborted();
      previews.set(left.toString(), before);
      previews.set(right.toString(), after);
      await vscode.commands.executeCommand('vscode.diff', left, right, 'Guide · ' + path.basename(target));
      signal.throwIfAborted();
      const answer = await vscode.window.showQuickPick([choice, {label:'Cancel',detail:'Leave the file as it is'}], {
        title:'Review Guide’s workspace change', placeHolder:'Review the diff, then choose an action.', ignoreFocusOut:true,
      }, cancellation.token);
      return answer?.label === action;
    } finally {
      signal.removeEventListener('abort', abort);
      cancellation.dispose();
      previews.delete(left.toString());
      previews.delete(right.toString());
    }
  }

  /** @type {GuideFileEdit} */
  return async (name, args, resolve, signal, automatic) => {
    const target = await resolve();
    checkEditor(target);
    const original = await snapshot(target);
    if (name === 'create' ? original : !original) {
      return {message:name === 'create' ? 'This file already exists.' : 'This file does not exist.'};
    }
    const before = original?.text ?? '';
    const after = name === 'create' ? args.content : name === 'update' ? replacement(before, args.old_text, args.new_text) : '';
    if (typeof after !== 'string' || after.includes('\0') || Buffer.byteLength(after) > maxBytes) throw new GuideFileEditError(blocked);
    if (name === 'update' && before === after) return {message:'The file already has the requested content.'};
    if (name !== 'create' && !automatic && !await review(name, target, before, after, signal)) {
      return {message:'The user did not approve this file change.'};
    }

    async function verify() {
      if (await resolve() !== target) throw new GuideFileEditError('The workspace path changed. Review a new proposal.');
      const current = await snapshot(target);
      if (name === 'create' && current) throw new GuideFileEditError('This file already exists.');
      if (await resolve() !== target || current?.text !== original?.text ||
          current?.stat.ino !== original?.stat.ino || current?.stat.dev !== original?.stat.dev ||
          current?.stat.ctimeMs !== original?.stat.ctimeMs) {
        throw new GuideFileEditError(automatic
          ? 'The file changed before Guide could apply the change. Read it and try again.'
          : 'The file changed after the preview. Review a new proposal.');
      }
      checkEditor(target);
      signal.throwIfAborted();
    }

    if (name === 'delete') {
      await verify();
      await vscode.workspace.fs.delete(vscode.Uri.file(target), {recursive:false,useTrash:true});
      return {message:'Moved the file to Trash.', changed:true};
    }

    // Stage in the same directory so publishing the contents is atomic.
    await verify();
    const temporary = path.join(path.dirname(target), '.conatus-' + randomUUID());
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(after, 'utf8');
        await handle.chmod(original ? original.stat.mode & 0o777 : 0o666 & ~process.umask());
      } finally {
        await handle.close();
      }
      await verify();
      if (name === 'create') await fs.link(temporary, target);
      else await fs.rename(temporary, target);
    } finally {
      await fs.unlink(temporary).catch(() => {});
    }
    return {message:name === 'create' ? 'Created the file.' : 'Updated the file.', changed:true};
  };
}

/** @typedef {(name:string, args:{content?:unknown, old_text?:unknown, new_text?:unknown},
 * resolve:() => Promise<string>, signal:AbortSignal, automatic:boolean) =>
 * Promise<{message:string, changed?:boolean}>} GuideFileEdit */

module.exports = {createGuideFileEdits, GuideFileEditError};
