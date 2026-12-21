const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join, relative, sep, posix } = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const root = join(__dirname, '..');

function assertAcyclic(graph) {
  const checked = new Set();
  const visiting = new Set();
  function visit(file) {
    if (checked.has(file)) return;
    if (visiting.has(file)) assert.fail('Dependency cycle: ' + [...visiting, file].join(' → '));
    visiting.add(file);
    for (const dependency of graph.get(file)) visit(dependency);
    visiting.delete(file);
    checked.add(file);
  }
  for (const file of graph.keys()) visit(file);
}

// Root modules are separate boundaries. Nested directories belong to their top-level feature.
function feature(file) {
  return file.split('/').slice(0,2).join('/');
}

function groupedGraph(modules, group) {
  const graph = new Map();
  for (const file of modules.keys()) graph.set(group(file),new Set());
  for (const [file,dependencies] of modules) {
    const from = group(file);
    for (const target of dependencies) {
      const to = group(target);
      if (from !== to) graph.get(from).add(to);
    }
  }
  return graph;
}

const rules = 'media/assessment/assessment.mjs';
const allowed = new Map([
  ['src/assessment', ['src/providers']],
  ['src/cli', ['src/assessment','src/codex','src/conversations','src/handover','src/providers','src/runtime','src/usage','src/workflow',
    'media/assessment/assessment-controller.mjs','package.json']],
  ['src/codex', ['src/handover','src/providers','src/usage','src/workspace']],
  ['src/conversations', ['src/handover','src/providers','src/workspace']],
  ['src/handover', ['src/providers']],
  ['src/messages', ['src/assessment','src/conversations',rules]],
  ['src/providers', ['src/extension-root.cjs','src/usage','src/workspace',rules]],
  ['media/conversation', ['media/sidebar.mjs',rules]],
  ['media/handover', ['media/sidebar.mjs',rules]],
  ['media/settings', ['media/sidebar.mjs']],
  ['media/usage', ['media/sidebar.mjs',rules]],
  ['media/workflow', ['media/sidebar.mjs','media/composer/composer.mjs',
    'media/conversation/reply-markdown.mjs','media/assessment/assessment-controller.mjs',rules]],
]);

// Inside workflow, only the application composes the independent coordinators.
// Policy modules stay independent of session, storage and execution code.
const workflowImports = new Map([
  ['application.cjs', ['src/workflow','src/usage/verification.cjs']],
  ['tasks.cjs', ['src/usage/task-result.cjs']],
  ['workflow.cjs', ['src/usage/task-result.cjs','workflow-transitions.cjs','workflow-plan.cjs',
    'project-plans.cjs','workflow-review.cjs','work-allocation.cjs']],
  ['guide-review.cjs', ['src/assessment/assessment-history.cjs',rules,'workflow-effort.cjs','workflow-review.cjs']],
  ['milestone-git.cjs', ['patch-content.cjs']],
  ['project-plans.cjs', ['workflow-plan.cjs']],
  ['workflow-plan.cjs', ['workflow-effort.cjs','work-allocation.cjs']],
  ['work-allocation.cjs', ['workflow-effort.cjs']],
  ['workflow-review.cjs', ['workflow-plan.cjs']],
  ['workflow-store.cjs', ['workflow-transitions.cjs']],
]);

function permitted(file, target) {
  const from = feature(file), to = feature(target);
  if (file === 'src/extension.cjs') return target.startsWith('src/');
  if (from === 'src/extension-host') return target.startsWith('src/') && target !== 'src/extension.cjs';
  if (file === 'media/view.mjs') return target.startsWith('media/');
  if (file === rules) return false;
  if (file.startsWith('src/') && target === 'src/errors.cjs') return true;
  if (from === 'src/workflow') {
    const imports = workflowImports.get(posix.relative(from,file)) ?? [];
    return imports.includes(to) || imports.includes(to === from ? posix.relative(from,target) : target);
  }
  const imports = allowed.get(from) ?? [];
  return from === to || imports.includes(to) || imports.includes(target);
}

/** @param {Map<string,string>} sources */
function checkDependencies(sources) {
  const modules = new Map();
  for (const file of sources.keys()) modules.set(file,new Set());
  for (const [file,source] of sources) {
    // Include CommonJS require, static imports, re-exports and lazy import() calls.
    for (const {fileName} of ts.preProcessFile(source,true,true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const target = posix.join(posix.dirname(file),fileName);
      assert.ok(modules.has(target), file + ' imports missing module ' + target);
      modules.get(file).add(target);
    }
  }
  assertAcyclic(modules);
  assertAcyclic(groupedGraph(modules,feature));
  assertAcyclic(groupedGraph(modules,file => feature(file) === file ? file : posix.dirname(file)));
  for (const [file,dependencies] of modules) {
    for (const target of dependencies) {
      assert.ok(permitted(file,target),'Prohibited dependency: ' + file + ' → ' + target);
    }
  }
}

function checkConstruction(file, source) {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) &&
        !(node.parent.parent === syntax && node.left.getText(syntax) === 'module.exports')) {
      assert.fail(file + ': pass ' + node.left.getText(syntax) + ' through a constructor or factory argument');
    }
    if (ts.isCallExpression(node) && ['Object.assign', 'Object.defineProperty', 'Object.defineProperties', 'Reflect.set']
        .includes(node.expression.getText(syntax))) {
      assert.fail(file + ': configure services through constructor or factory arguments');
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
}

test('activation and service factories pass dependencies through construction', () => {
  for (const file of ['src/extension.cjs', 'src/extension-host/services.cjs']) {
    checkConstruction(file, readFileSync(join(root, file), 'utf8'));
  }
});

test('construction checks reject dependency assignments in activation and factory callbacks', () => {
  const file = 'src/extension.cjs';
  checkConstruction(file, 'const session = new CodexSession({ metrics });');
  for (const source of [
    'function activate() { session.metrics = metrics; }',
    'function createSession() { session["metrics"] = metrics; }',
    'function activate() { register(() => { session.metrics = metrics; }); }',
    'function activate() { Object.assign(session, { metrics }); }',
  ]) {
    assert.throws(() => checkConstruction(file, source), /constructor or factory argument/);
  }
});

test('host and sidebar imports respect feature boundaries and remain acyclic', () => {
  const sources = new Map([['package.json', '']]);
  for (const base of ['src', 'media']) {
    for (const entry of readdirSync(join(root, base), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name)) continue;
      const file = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
      if (file.startsWith('media/generated/')) continue;
      sources.set(file,readFileSync(join(root,file),'utf8'));
    }
  }
  checkDependencies(sources);
});

test('entry points compose features and the host can load shared assessment rules', () => {
  checkDependencies(new Map([
    ['src/extension.cjs', "require('./extension-host/services.cjs')"],
    ['src/extension-host/services.cjs', "require('../workflow/application.cjs'); require('../workflow/tasks.cjs')"],
    ['src/workflow/application.cjs', "require('./workflow.cjs'); require('./guide-review.cjs')"],
    ['src/workflow/tasks.cjs', "require('../usage/task-result.cjs')"],
    ['src/workflow/workflow.cjs', "require('./workflow-transitions.cjs')"],
    ['src/workflow/workflow-transitions.cjs', ''],
    ['src/workflow/guide-review.cjs', "import('../../media/assessment/assessment.mjs')"],
    ['src/usage/task-result.cjs', "require('./verification.cjs')"],
    ['src/usage/verification.cjs', ''],
    ['media/view.mjs', "import './workflow/workflow.mjs'"],
    ['media/workflow/workflow.mjs', "import '../assessment/assessment.mjs'"],
    [rules, ''],
  ]));
});

test('one-way boundary violations identify both modules without needing a cycle', () => {
  for (const [file,target] of [
    ['src/workflow/tasks.cjs','src/workflow/workflow.cjs'],
    ['src/workflow/workflow.cjs','src/workflow/tasks.cjs'],
    ['src/workflow/workflow-transitions.cjs','src/workflow/workflow-store.cjs'],
    ['src/workflow/workflow.cjs','src/workflow/milestone-git.cjs'],
    ['src/workflow/tasks.cjs','src/codex/codex-session.cjs'],
    ['src/usage/nested/result.cjs','src/workflow/application.cjs'],
    ['src/providers/model.cjs','src/extension.cjs'],
    ['src/providers/model.cjs','src/extension-host/services.cjs'],
    ['src/extension-host/services.cjs','src/extension.cjs'],
    ['src/messages/commands.cjs','media/assessment/assessment-controller.mjs'],
    ['media/view.mjs','src/workflow/application.cjs'],
    ['media/composer/input.mjs','media/workflow/workflow.mjs'],
    [rules,'media/sidebar.mjs'],
  ]) {
    const path = posix.relative(posix.dirname(file),target);
    const specifier = JSON.stringify(path.startsWith('.') ? path : './' + path);
    for (const source of ['require(' + specifier + ')','import ' + specifier,
      'export * from ' + specifier,'import(' + specifier + ')']) {
      assert.throws(() => checkDependencies(new Map([[file,source],[target,'']])),
        {message:'Prohibited dependency: ' + file + ' → ' + target},source);
    }
  }
});

test('missing modules, module cycles and feature-only cycles remain distinct failures', () => {
  assert.throws(() => checkDependencies(new Map([
    ['src/usage/a.cjs',"require('./missing.cjs')"],
  ])),/imports missing module/);
  assert.throws(() => checkDependencies(new Map([
    ['src/usage/a.cjs',"require('./b.cjs')"],['src/usage/b.cjs',"require('./a.cjs')"],
  ])),/Dependency cycle: src\/usage\/a\.cjs/);
  assert.throws(() => checkDependencies(new Map([
    ['src/usage/a.cjs',"require('../codex/b.cjs')"],['src/codex/b.cjs',''],
    ['src/codex/c.cjs',"require('../usage/d.cjs')"],['src/usage/d.cjs',''],
  ])),/Dependency cycle: src\/usage → src\/codex → src\/usage/);
  assert.throws(() => checkDependencies(new Map([
    ['src/usage/log/a.cjs',"require('../data/b.cjs')"],['src/usage/data/b.cjs',''],
    ['src/usage/data/c.cjs',"require('../log/d.cjs')"],['src/usage/log/d.cjs',''],
  ])),/Dependency cycle: src\/usage\/log → src\/usage\/data → src\/usage\/log/);
});
