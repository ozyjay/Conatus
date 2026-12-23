import MarkdownIt from 'markdown-it/browser';

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const renderedSources = new WeakMap();

// Local files are opened through the extension host.
const isWebLink = url => /^https?:\/\//i.test(url) && URL.canParse(url);
function isWorkspaceLink(url) {
  const file = url.split('#', 1)[0];
  try {
    const decoded = decodeURIComponent(file);
    return Boolean(decoded) && !/^(?:\/\/|[a-z][\w+.-]*:)/i.test(decoded) &&
      !/[\\?\0]/.test(decoded) && !decoded.split('/').includes('..');
  } catch {
    return false;
  }
}
// Translate file:line and file:start–end into the editor's existing line anchors.
function workspaceTarget(value) {
  if (value.includes('#')) return value;
  return value.replace(/(?<=\.\w+):([1-9]\d*)(?:(?:-|–|%E2%80%93)([1-9]\d*))?$/i,
    (_, start, end) => '#L' + start + (end ? '-L' + end : ''));
}
markdown.validateLink = url => isWebLink(url) || isWorkspaceLink(workspaceTarget(url));
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const href = token.attrGet('href');
  if (!isWebLink(href)) {
    token.attrSet('data-workspace-file', workspaceTarget(href));
    token.attrSet('href', '#');
  }
  return renderer.renderToken(tokens, index, options);
};

const fileReference = /(?<![^\s([{"'“])\/?(?:[\w.@+-]+\/)*[\w.@+-]+\.\w+:[1-9]\d*(?:[-–][1-9]\d*)?(?=$|[\s)\]}"'”,.;!?])/gu;
markdown.core.ruler.after('linkify', 'workspace_references', state => {
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue;
    let inLink = false;
    block.children = block.children.flatMap(token => {
      if (token.type === 'link_open') inLink = true;
      if (token.type === 'link_close') inLink = false;
      if (inLink || (token.type !== 'text' && token.type !== 'code_inline')) return [token];
      const parts = [];
      const segment = content => Object.assign(new state.Token(token.type, token.tag, 0), { content });
      let offset = 0;
      for (const match of token.content.matchAll(fileReference)) {
        const value = match[0];
        if (token.type === 'code_inline' && value !== token.content) continue;
        if (!isWorkspaceLink(workspaceTarget(value))) continue;
        if (match.index > offset) parts.push(segment(token.content.slice(offset, match.index)));
        const link = new state.Token('link_open', 'a', 1);
        link.attrSet('href', value);
        parts.push(link, segment(value), new state.Token('link_close', 'a', -1));
        offset = match.index + value.length;
      }
      if (!offset) return [token];
      if (offset < token.content.length) parts.push(segment(token.content.slice(offset)));
      return parts;
    });
  }
});

markdown.block.ruler.before('paragraph', 'browser_status', (state, startLine, endLine, silent) => {
  const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
  const match = /^::browser-complete\{title="([^"\r\n]*)"\}\s*$/.exec(line);
  if (!match) return false;
  if (!silent) {
    const open = state.push('paragraph_open', 'p', 1);
    open.attrSet('class', 'browser-status');
    const text = state.push('inline', '', 0);
    text.content = match[1];
    text.children = [];
    state.push('paragraph_close', 'p', -1);
  }
  state.line = startLine + 1;
  return true;
});
markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const alt = renderer.renderInlineAsText(tokens[index].children, options, env);
  return markdown.utils.escapeHtml(alt);
};

markdown.renderer.rules.table_open = () =>
  '<div class="reply-table" tabindex="0" role="region" aria-label="Table"><table>\n';
markdown.renderer.rules.table_close = () => '</table></div>\n';
for (const rule of ['th_open', 'td_open']) {
  markdown.renderer.rules[rule] = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    const style = token.attrIndex('style');
    if (style !== -1 && token.attrs) {
      const [, alignment] = String(token.attrs[style][1]).split(':');
      token.attrs.splice(style, 1);
      token.attrSet('class', 'reply-align-' + alignment);
    }
    return renderer.renderToken(tokens, index, options);
  };
}

export async function renderReply(element, source = '', streaming = false) {
  const previous = renderedSources.get(element);
  if (previous?.source === source && previous.streaming === streaming) return;
  // The parser escapes Markdown text and never passes through raw HTML.
  element.innerHTML = markdown.render(source);
  for (const block of element.querySelectorAll('pre')) block.tabIndex = 0;
  element.hidden = !source;
  const current = { source, streaming };
  renderedSources.set(element, current);
  if (streaming) return;
  const diagrams = element.querySelectorAll('pre > code.language-mermaid');
  if (!diagrams.length) return;
  try {
    const { showDiagram } = await import('./diagram.mjs');
    for (const code of diagrams) {
      if (renderedSources.get(element) !== current) return;
      try { showDiagram(code); } catch { /* Keep the original code on parse errors. */ }
    }
  } catch { /* Source remains readable if the renderer cannot load. */ }
}
