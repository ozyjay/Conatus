import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openWorkspaceFile } from '../src/workspace/workspace-file.cjs';
import { JSDOM } from 'jsdom';
import { renderReply } from '../media/conversation/reply-markdown.mjs';

test('Chat and Codex render assistant Markdown as each reply streams', async t => {
  const html = await readFile(new URL('../media/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html);
  const { document } = window;
  const messages = [];
  Object.assign(globalThis, {
    window,
    document,
    Option: window.Option,
    acquireVsCodeApi: () => ({ getState: () => ({ mode: 'chat' }), setState() {}, postMessage: message => messages.push(message) }),
  });
  t.after(() => {
    window.close();
    for (const key of ['window', 'document', 'Option', 'acquireVsCodeApi']) delete globalThis[key];
  });
  await import('../media/view.mjs');
  const receive = data => window.dispatchEvent(new window.MessageEvent('message', { data }));
  const entry = { id:'guide-turn', draft: '**Keep this literal**', effort: 'low', status: 'inProgress' };
  const chatState = reply => receive({ type: 'chatState', streamId:'stream', entries: [{ ...entry, reply }], busy: true });

  chatState('## Example\n\n```js\nconst value =');
  const rendered = document.querySelector('.turn-reply');
  assert.ok(rendered);
  assert.equal(rendered.querySelector('h2')?.textContent, 'Example');
  assert.equal(rendered.querySelector('pre code')?.textContent.trim(), 'const value =');
  assert.equal(rendered.querySelector('pre')?.tabIndex, 0);
  assert.equal(document.querySelector('.turn-draft')?.textContent, entry.draft);
  assert.equal(document.querySelector('.turn-draft strong'), null);

  const finalReply = '## Example\n\n```js\nconst value = 42;\n```\n\n- **Done** with `value`.';
  chatState(finalReply);
  assert.equal(rendered.querySelector('code.language-js')?.textContent.trim(), 'const value = 42;');
  assert.equal(rendered.querySelector('ul li strong')?.textContent, 'Done');
  const previousCode = rendered.querySelector('pre');
  chatState(finalReply);
  assert.equal(rendered.querySelector('pre'), previousCode);

  chatState('According to your [refactor notes](docs/app-server-refactor.md#L5-L11), see below.');
  rendered.querySelector('a')?.click();
  assert.deepEqual(messages.at(-1), { type: 'openWorkspaceFile', path: 'docs/app-server-refactor.md#L5-L11' });

  chatState('Coverage (`tsconfig.json:8–15`). See src/view.mjs:2-4, docs/notes.md:5.');
  rendered.querySelector('code')?.click();
  assert.deepEqual(messages.at(-1), { type: 'openWorkspaceFile', path: 'tsconfig.json#L8-L15' });
  assert.deepEqual([...rendered.querySelectorAll('a')].map(a => a.dataset.workspaceFile),
    ['tsconfig.json#L8-L15', 'src/view.mjs#L2-L4', 'docs/notes.md#L5']);

  const action = selector => /** @type {HTMLButtonElement} */ (document.querySelector(selector));
  assert.equal(action('.delete-prompt').disabled, true);
  receive({type:'chatState', streamId:'stream', entries:[{...entry, status:'completed', reply:finalReply}], busy:false});
  const turn = {mode:'chat', streamId:'stream', turnId:entry.id};
  action('.copy-prompt').click();
  action('.copy-response').click();
  action('.delete-prompt').click();
  assert.deepEqual(messages.slice(-3), [
    {type:'copyTurn', ...turn, part:'prompt'},
    {type:'copyTurn', ...turn, part:'response'},
    {type:'deleteTurn', ...turn},
  ]);

  /** @type {HTMLInputElement} */ (document.querySelector('input[name="mode"][value="codex"]')).click();
  receive({ type: 'codexState', entries: [{ ...entry, id:'work-turn', reply: '| Option | Count |\n| --- | ---: |\n| A | 4 |' }] });
  const table = /** @type {HTMLElement} */ (document.querySelector('.turn-reply .reply-table'));
  assert.equal(table.tabIndex, 0);
  assert.equal(table.querySelector('thead th')?.textContent, 'Option');
  assert.equal(table.querySelector('tbody .reply-align-right')?.textContent, '4');
  assert.equal(table.querySelector('th[style], td[style]'), null);
});

test('file references respect explicit links, code examples and workspace boundaries', async t => {
  const { window } = new JSDOM();
  t.after(() => window.close());
  const reply = window.document.body;
  await renderReply(reply, [
    '[`file.ts:3`](src/file.ts:3–7) [docs.md:2](https://example.test/)',
    '`../private.ts:4` ../private.ts:4 `run file.ts:3` [command](command:123)',
    '~~~', 'file.ts:3', '~~~',
  ].join('\n'));
  assert.deepEqual([...reply.querySelectorAll('a')].map(a => a.dataset.workspaceFile ?? a.href),
    ['src/file.ts#L3-L7', 'https://example.test/']);
});

test('Markdown renders web links and text without activating embedded HTML, images or command links', t => {
  const { window } = new JSDOM('<div id="reply"></div>');
  t.after(() => window.close());
  const reply = window.document.getElementById('reply');
  assert.ok(reply);
  renderReply(reply, [
    '> A quotation with *emphasis*.',
    '',
    '[Documentation](https://example.test/docs) and https://example.test/more',
    '',
    '<script>alert(1)</script>',
    '<img src="https://example.test/html.png" onerror="alert(1)">',
    '',
    '![Diagram description](https://example.test/image.png)',
    '',
    '[Command](command:workbench.action.reloadWindow) [Script](javascript&#x3a;alert%281%29)',
    '[File](file:///tmp/example) [Relative](../example)',
    '[Network](//example.test) [Encoded](%2e%2e/example) [Scheme](data:text/plain,hello)',
  ].join('\n'));
  assert.equal(reply.querySelector('blockquote em')?.textContent, 'emphasis');
  assert.deepEqual([...reply.querySelectorAll('a')].map(link => link.href), [
    'https://example.test/docs', 'https://example.test/more',
    'https://example.test/html.png',
  ]);
  assert.equal(reply.querySelector('script, img, [onerror]'), null);
  assert.match(reply.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(reply.textContent, /Diagram description/);
});

test('browser status directives render as text and absolute workspace links remain actionable', t => {
  const { window } = new JSDOM('<div id="reply"></div>');
  t.after(() => window.close());
  const reply = window.document.getElementById('reply');
  assert.ok(reply);
  renderReply(reply, [
    '::browser-complete{title="Encountered unavailable browser host"}',
    '',
    '[README.md](/Users/example/project/README.md)',
    '',
    '`::browser-complete{title="Example"}`',
    '',
    '~~~text',
    '::browser-complete{title="Code example"}',
    '~~~',
  ].join('\n'));
  assert.equal(reply.querySelector('.browser-status')?.textContent, 'Encountered unavailable browser host');
  assert.equal(reply.querySelector('a')?.textContent, 'README.md');
  assert.equal(reply.querySelector('a')?.dataset.workspaceFile, '/Users/example/project/README.md');
  assert.equal(reply.querySelector('a')?.getAttribute('href'), '#');
  assert.match(reply.querySelector('code')?.textContent ?? '', /^::browser-complete/);
  assert.match(reply.querySelector('pre code')?.textContent ?? '', /^::browser-complete/);
});

test('workspace links select inclusive lines and stay inside the workspace', async () => {
  const root = fileURLToPath(new URL('../docs/', import.meta.url));
  const opened = [];
  const editor = {
    document: {
      lineCount: 20,
      lineAt: index => ({ range: { start: [index, 0], end: [index, 10] } }),
    },
    revealRange(range) { this.visible = range; },
  };
  const vscode = {
    Uri: { file: file => file },
    window: { showTextDocument(file) { opened.push(file); return editor; } },
    Selection: class {
      constructor(start, end) { Object.assign(this, { start, end }); }
    },
  };
  await openWorkspaceFile(vscode, root, './app-server-refactor.md#L5-L11');
  assert.equal(opened[0], root + 'app-server-refactor.md');
  assert.deepEqual(editor.selection.start, [4, 0]);
  assert.deepEqual(editor.selection.end, [10, 10]);
  assert.equal(editor.visible, editor.selection);
  await openWorkspaceFile(vscode, root, root + 'architecture.md#L3');
  assert.deepEqual(editor.selection.start, [2, 0]);
  assert.deepEqual(editor.selection.end, [2, 10]);
  await openWorkspaceFile(vscode, root, '%2e%2e/README.md');
  assert.equal(opened.length, 2);
});

test('completed Mermaid blocks render isolated diagrams with zoom and source controls', async t => {
  const { window } = new JSDOM('<div id="reply"></div>');
  t.after(() => window.close());
  const reply = window.document.getElementById('reply');
  assert.ok(reply);
  // jsdom does not decode SVG images.
  const prototype = window.HTMLImageElement.prototype;
  const src = Object.getOwnPropertyDescriptor(prototype, 'src');
  const setSource = src?.set;
  assert.ok(setSource);
  Object.defineProperty(prototype, 'src', {
    ...src, set(value) { setSource.call(this, value); this.onload(); },
  });
  const source = '~~~mermaid\nflowchart TD\nA[Draft] --> B[Review]\n~~~';
  await renderReply(reply, source, true);
  assert.equal(reply.querySelector('img'), null);
  await renderReply(reply, source, false);
  const image = reply.querySelector('img');
  assert.ok(image);
  assert.match(image.src, /^data:image\/svg\+xml/);
  const svg = decodeURIComponent(image.src.split(',')[1]);
  assert.match(svg, /Draft/);
  assert.match(svg, /Review/);
  assert.doesNotMatch(svg, /@import/);
  assert.equal(reply.querySelector('svg'), null);
  const root = window.document.documentElement;
  root.style.setProperty('--accent','#ffacc8');
  root.dataset.palette = 'rose';
  await Promise.resolve();
  assert.match(decodeURIComponent(image.src), /--accent:#ffacc8/);
  assert.equal(reply.querySelectorAll('.reply-diagram').length,1);
  Object.defineProperty(image, 'naturalWidth', {value: 500});
  assert.ok(image.parentElement);
  Object.defineProperty(image.parentElement, 'clientWidth', {value: 300});
  const [minus, fit, plus, toggle] = reply.querySelectorAll('button');
  plus.click();
  assert.equal(image.width, 600);
  minus.click();
  assert.equal(image.hasAttribute('width'), false);
  plus.click();
  fit.click();
  assert.equal(image.hasAttribute('width'), false);
  toggle.click();
  assert.equal(reply.querySelector('pre')?.hidden, false);
  assert.equal(image.parentElement.hidden, true);
  toggle.click();
  assert.equal(image.parentElement.hidden, false);
  await renderReply(reply, '~~~mermaid\nunsupported diagram\n~~~\n\n~~~text\nA --> B\n~~~');
  assert.equal(reply.querySelectorAll('pre').length, 2);
  assert.equal(reply.querySelector('img'), null);
});
