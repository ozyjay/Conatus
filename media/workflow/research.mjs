import { byId as el } from '../sidebar.mjs';
import { effortLabels } from '../assessment/assessment.mjs';

export function createResearch(post) {
  const web = el('access-web'), files = el('access-files');
  const task = (action, fields) => post({type:'task', action, ...fields});

  function render(chat, codex, connected) {
    el('research').hidden = !connected;
    const choose = files => post({type:'chatAccess', web:web.checked, files, root:chat.root});
    web.onchange = () => post({type:'chatAccess', web:web.checked});
    files.onchange = () => choose(files.checked);
    const skills = el('access-skills');
    skills.checked = !!chat.access?.skills;
    skills.disabled = chat.busy || !chat.workspaceAvailable || !chat.access?.files;
    skills.onchange = () => post({type:'chatAccess', web:web.checked, skills:skills.checked, root:chat.root});
    const automatic = el('automatic-file-changes');
    automatic.checked = !!chat.access?.automaticFileChanges;
    automatic.disabled = chat.busy || !chat.workspaceAvailable || !chat.access?.files;
    automatic.onchange = () => post({
      type:'chatAccess', web:web.checked, automaticFileChanges:automatic.checked, root:chat.root,
    });
    el('file-choice').hidden = !connected || !chat.askFiles || chat.busy;
    el('allow-files').onclick = () => choose(true);
    el('deny-files').onclick = () => choose(false);
    web.checked = !!chat.access?.web;
    files.checked = !!chat.access?.files;
    web.disabled = chat.busy || (!!chat.ollama && !chat.automaticOllama);
    el('files-provider').textContent = chat.ollama ? 'local Ollama' : 'OpenAI';
    files.disabled = chat.busy || !chat.workspaceAvailable;
    el('access-hint').textContent = [
      chat.automaticOllama ? 'Public search uses local SearXNG, which sends search terms to its upstream engines. Enable it for public queries.'
        : chat.ollama ? 'Choose automatic Qwen4 profiles to enable SearXNG search.' : '',
      !chat.workspaceAvailable && 'Files require one trusted local folder.',
      chat.workspaceAvailable && !chat.ollama && 'Workspace reads share names, matches and excerpts with OpenAI.',
      chat.workspaceAvailable && 'Automatic file changes apply requested edits immediately and move deleted files to Trash.',
      chat.workspaceAvailable && 'Enabling skills shares skill files with Guide.',
      codex.error || (codex.needsLogin && 'Sign in to Codex to run tasks.'),
    ].filter(Boolean).join(' ');
  }

  function result(container, entry, index, chat, codex) {
    const record = chat.tasks?.find(t => t.index === index);
    const activity = record?.live ? codex.entries?.find(e => e.taskId === record.id)?.activities ?? [] : [];
    const signature = JSON.stringify([record, activity.length, activity.at(-1)?.status,
      entry.references, entry.fileChanges, entry.searchNotice, codex.stopping, record?.live && codex.taskStatus]);
    if (container.renderKey === signature) return;
    container.renderKey = signature;
    const expanded = container.querySelector('.task-activity')?.open;
    const changesExpanded = container.querySelector('.guide-file-changes')?.open;
    container.replaceChildren();
    container.hidden = !record && !entry.references?.length && !entry.fileChanges?.length && !entry.searchNotice;
    if (container.hidden) return;
    const add = (tag, text, parent = container) => {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    };
    if (entry.searchNotice) add('p', entry.searchNotice);
    if (entry.fileChanges?.length) {
      const details = add('details','');
      details.className = 'guide-file-changes';
      details.open = !!changesExpanded;
      add('summary', 'Workspace changes · ' + entry.fileChanges.length, details);
      const actions = {create:'Created', update:'Updated', delete:'Moved to Trash'};
      for (const change of entry.fileChanges) add('p', actions[change.action] + ' · ' + change.path, details);
    }
    if (entry.references?.length) {
      const details = add('details','');
      add('summary', 'Research · ' + entry.references.length, details);
      for (const ref of entry.references) {
        if (ref.url && /^https?:\/\//i.test(ref.url)) {
          const link = add('a',ref.title || ref.url, details);
          link.href = ref.url;
          link.title = ref.url;
        } else if (ref.file) {
          const range = ref.end && ref.end !== ref.line ? '–' + ref.end : '';
          add('button',ref.file + ':' + ref.line + range,details).onclick = () =>
            post({type:'openReference', index, file:ref.file, line:ref.line});
        } else add('p',ref.action === 'web' ? 'Web search' : ref.action + ' · ' + ref.directory, details);
      }
    }
    container.classList.toggle('task-card', !!record);
    if (record) {
      add('strong','Codex · ' + (record.live ? codex.taskStatus || 'Starting…' : record.state));
      if (record.model) add('small', [record.destination, record.model, effortLabels[record.effort]].filter(Boolean).join(' · '));
      if (record.summary) {
        add('p', (record.share === false ? 'Codex only' : 'Included in Guide') + '\n' + record.summary);
        const link = add('button','Link next correction');
        link.title = 'Mark this result unsuccessful and link the next Guide request. No Codex text is shared.';
        link.onclick = () => document.dispatchEvent(new window.CustomEvent('linkCorrection',{detail:record.id}));
      }
      if (record.live) {
        if (activity.length) {
          const details = add('details','');
          details.className = 'task-activity';
          details.open = !!expanded;
          add('summary', 'Codex only · ' + activity.length + ' activities', details);
          for (const item of activity.slice(-6)) add('p',item.kind + ' · ' + item.status,details);
        }
      }
      if (record.state === 'unknown') add('p','Outcome unknown. Refresh the result before starting more work.');
      add('button','Open in Work').onclick = () => task('open',{id:record.id});
      if (record.live) {
        const stop = add('button',codex.stopping ? 'Stopping…' : 'Stop task');
        stop.disabled = !!codex.stopping;
        stop.onclick = () => task('stop',{id:record.id});
      }
      else if (!record.summary) add('button','Refresh result').onclick = () => task('refresh',{id:record.id});
    }
  }

  return {render, result};
}
