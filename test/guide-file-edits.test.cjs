const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Research, researchReply} = require('../src/workspace/research.cjs');
const {createGuideFileEdits} = require('../src/workspace/guide-file-edits.cjs');

async function fixture(t, automaticFileChanges = false) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'conatus-guide-files-')));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const controller = new AbortController();
  const previews = [];
  const trash = [];
  const changes = [];
  let available = true;
  let decide = async () => true;
  /** @type {(uri:unknown) => string} */
  let content = () => '';
  const vscode = /** @type {any} */ ({
    Uri:{
      from:({path}) => ({toString:() => path}),
      file:fsPath => ({fsPath}),
    },
    CancellationTokenSource:class {
      cancel() {}
      dispose() {}
    },
    window:{showQuickPick:async choices => await decide() ? choices[0] : undefined},
    commands:{executeCommand:async (command, before, after) => {
      assert.equal(command,'vscode.diff');
      previews.push([content(before),content(after)]);
    }},
    workspace:{
      textDocuments:[],
      registerTextDocumentContentProvider(scheme, provider) {
        assert.equal(scheme,'conatus-file-preview');
        content = provider.provideTextDocumentContent;
      },
      fs:{delete:async (uri, options) => {
        trash.push(options);
        await fs.unlink(uri.fsPath);
      }},
    },
  });
  const edit = createGuideFileEdits(vscode,{subscriptions:[]});
  const research = new Research({files:true,web:false,automaticFileChanges},root,() => available,() => {},undefined,edit,
    change => changes.push(change));
  const execute = (name, args) => research.execute({
    namespace:'workspace', name, arguments:JSON.stringify(args),
  },controller.signal);
  return {root, controller, previews, trash, changes, vscode, research, execute, edit,
    respond:action => { decide = action; },
    revoke:() => { available = false; },
  };
}

test('automatic Guide file changes apply CRUD and report only completed mutations', async t => {
  const {root,execute,research,respond,previews,changes,trash,vscode,revoke} = await fixture(t,true);
  respond(() => assert.fail('Automatic file changes must not open a review prompt.'));
  const file = {path:'draft.md'};
  const destination = path.join(root,file.path);
  const update = {...file,old_text:'Before',new_text:'After'};
  const updateTool = research.tools.find(group => group.name === 'workspace')?.tools.find(tool => tool.name === 'update');
  assert.match(updateTool?.description ?? '',/Applies immediately/);
  assert.equal(await execute('create',{...file,content:'Before'}),'Created the file.');
  assert.equal(await execute('create',{...file,content:'Overwrite'}),'This file already exists.');
  assert.match(await execute('read',{...file,line:1}),/Before/);
  assert.equal(await execute('update',update),'Updated the file.');
  assert.equal(await fs.readFile(destination,'utf8'),'After');
  assert.match(await execute('update',update),/match exactly once/);
  vscode.workspace.textDocuments.push({uri:{scheme:'file',fsPath:destination},isDirty:true});
  assert.match(await execute('delete',file),/unsaved editor changes/);
  vscode.workspace.textDocuments.length = 0;
  assert.equal(await execute('delete',file),'Moved the file to Trash.');
  assert.equal(await execute('delete',file),'This file does not exist.');
  await assert.rejects(fs.stat(destination),{code:'ENOENT'});
  assert.deepEqual(changes,['create','update','delete'].map(action => ({action,path:file.path})));
  assert.deepEqual(trash,[{recursive:false,useTrash:true}]);
  assert.deepEqual(previews,[]);
  revoke();
  await assert.rejects(execute('create',{...file,content:'Blocked'}),/permissions changed/);
});

test('Guide retains automatic file activity if the reply stops after the edit', async t => {
  const {root,edit} = await fixture(t,true);
  const {ChatSession} = require('../src/conversations/chat-session.cjs');
  const model = {id:'local', efforts:['low']};
  let onSave = () => {};
  const saved = new Promise(resolve => { onSave = () => resolve(undefined); });
  const chat = new ChatSession({
    local:{tag:'test'}, chatModel:model,
    async reply(_, history, effort, signal, onDelta, research) {
      assert.equal(await research.execute({namespace:'workspace',name:'create',
        arguments:JSON.stringify({path:'note.md',content:'Draft'})},signal),'Created the file.');
      throw Error('Interrupted provider reply.');
    },
  },() => {},() => { if (!chat.active) onSave(); },undefined,undefined,{workspace:() => root,editFile:edit});
  assert.equal(chat.setAccess({web:false,root,automaticFileChanges:true}),false);
  assert.equal(chat.setAccess({web:false,root,files:true}),true);
  assert.equal(chat.setAccess({web:false,root:'/other',automaticFileChanges:true}),false);
  assert.equal(chat.setAccess({web:false,root,automaticFileChanges:true}),true);
  assert.ok(chat.send('Create note.md with Draft.','low'));
  await saved;
  assert.equal(chat.entries[0].status,'failed');
  assert.deepEqual(chat.entries[0].fileChanges,[{action:'create',path:'note.md'}]);
  assert.equal(chat.setAccess({web:false,root,files:false}),true);
  assert.equal(chat.access.automaticFileChanges,undefined);
  assert.equal(chat.setAccess({web:false,root,files:true}),true);
  assert.equal(chat.access.automaticFileChanges,undefined);
});

test('Guide creates files directly and reviews updates and moves to Trash', async t => {
  const {root,research,controller,execute,previews,trash,respond} = await fixture(t);
  const file = path.join(root,'plan.md');
  respond(() => assert.fail('Creation must not open a review prompt.'));
  let requests = 0;
  const reply = await researchReply(async params => {
    assert.ok(params.tools.some(tool => tool.name === 'workspace_create'));
    if (++requests === 1) {
      return {text:'', output:[{type:'function_call',name:'workspace_create',call_id:'edit-1',
        arguments:JSON.stringify({path:'plan.md',content:'# Plan\r\nNext\r\n'})}]};
    }
    assert.equal(params.input.at(-1).output,'Created the file.');
    return {text:'Created the plan.',output:[]};
  },{input:[]},research,controller.signal,() => {},() => {});
  assert.equal(reply,'Created the plan.');
  assert.equal(await execute('create',{path:'plan.md',content:'Replacement'}),'This file already exists.');
  assert.equal(await fs.readFile(file,'utf8'),'# Plan\r\nNext\r\n');
  assert.deepEqual(previews,[]);

  respond(async () => true);
  assert.equal(await execute('update',{path:'plan.md',old_text:'# Plan\nNext',new_text:'# Plan\nDone'}),'Updated the file.');
  assert.equal(await fs.readFile(file,'utf8'),'# Plan\r\nDone\r\n');
  assert.equal(await execute('delete',{path:'plan.md'}),'Moved the file to Trash.');
  await assert.rejects(fs.stat(file),{code:'ENOENT'});
  assert.deepEqual(trash,[{recursive:false,useTrash:true}]);
  assert.deepEqual(previews,[['# Plan\r\nNext\r\n','# Plan\r\nDone\r\n'],['# Plan\r\nDone\r\n','']]);
});

test('Guide respects a declined proposal and rechecks file changes, editor state and cancellation', async t => {
  const {root,execute,respond,controller,vscode,trash} = await fixture(t);
  const file = path.join(root,'plan.md');
  await fs.writeFile(file,'Before');
  respond(async () => false);
  assert.match(await execute('delete',{path:'plan.md'}),/did not approve/);
  respond(async () => {
    await fs.writeFile(file,'Edited elsewhere');
    return true;
  });
  assert.match(await execute('update',{path:'plan.md',old_text:'Before',new_text:'After'}),/changed after the preview/);
  assert.equal(await fs.readFile(file,'utf8'),'Edited elsewhere');

  vscode.workspace.textDocuments.push({uri:{scheme:'file',fsPath:file},isDirty:true});
  assert.match(await execute('delete',{path:'plan.md'}),/unsaved editor changes/);
  vscode.workspace.textDocuments.length = 0;
  respond(async () => {
    controller.abort();
    return true;
  });
  await assert.rejects(execute('delete',{path:'plan.md'}),{name:'AbortError'});
  assert.equal(trash.length,0);
});

test('Guide blocks path escapes, symlinks and unapproved workspace access', async t => {
  const {root,execute,previews,revoke} = await fixture(t);
  await fs.symlink(root,path.join(root,'alias'));
  for (const file of ['../outside.md','.git/config','alias/new.md']) {
    assert.match(await execute('create',{path:file,content:'new'}),/unavailable|could not change/i);
  }
  assert.equal(previews.length,0);
  revoke();
  await assert.rejects(execute('create',{path:'plan.md',content:'new'}),/permissions changed/);
});
