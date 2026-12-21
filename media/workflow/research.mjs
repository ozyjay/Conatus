import { byId as el } from '../sidebar.mjs';
import { workflowControls } from './workflow.mjs';
import { Composer } from '../composer/composer.mjs';
import { AssessmentController } from '../assessment/assessment-controller.mjs';
import { effortLabels, interactionFor } from '../assessment/assessment.mjs';

export function createResearch(post, nextId, handover, preferences, getAssessment) {
  const web = el('access-web'), files = el('access-files');
  const panel = el('task'), draft = el('task-draft'), effort = el('task-effort');
  const checks = new AssessmentController(post, nextId);
  const task = (action, fields) => post({type:'task', action, ...fields});
  let preview, editor, sending, renderedModel;
  const flow = workflowControls(post,getAssessment,preferences,update,() => {
    el('task-guidance').checked = false;
    if (preview) editor?.scheduleAssessment();
  });
  function render(chat, codex, connected, mode) {
    flow.showResult(mode === 'chat' ? chat : undefined, mode);
    el('research').hidden = !connected;
    const choose = files => post({type:'chatAccess', web:web.checked, files, root:chat.root});
    web.onchange = () => post({type:'chatAccess', web:web.checked});
    files.onchange = () => choose(files.checked);
    const skills = el('access-skills');
    skills.checked = !!chat.access?.skills;
    skills.disabled = chat.busy || !chat.workspaceAvailable || !chat.access?.files;
    skills.onchange = () => post({type:'chatAccess', web:web.checked, skills:skills.checked, root:chat.root});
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
      chat.workspaceAvailable && 'Enabling skills shares skill files with Guide.',
      codex.error || (codex.needsLogin && 'Sign in to Codex to run tasks.'),
    ].filter(Boolean).join(' ');
  }

  function result(container, entry, index, chat, codex, latest) {
    const record = chat.tasks?.find(t => t.index === index);
    const canReview = entry.proposal && entry.status === 'completed';
    const activity = record?.live ? codex.entries?.find(e => e.taskId === record.id)?.activities ?? [] : [];
    const signature = JSON.stringify([latest, record, entry.dismissed, activity.length, activity.at(-1)?.status,
      entry.references, entry.searchNotice, canReview, chat.busy, codex.busy, codex.loading, codex.error, codex.needsLogin, codex.model?.id,
      codex.cwd, record?.live && codex.taskStatus, !!handover.pending]);
    if (container.renderKey === signature) return;
    container.renderKey = signature;
    const expanded = container.querySelector('.task-activity')?.open;
    container.replaceChildren();
    container.hidden = !record && !canReview && !entry.references?.length && !entry.searchNotice;
    if (container.hidden) return;
    const add = (tag, text, parent = container) => {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    };
    if (entry.searchNotice) add('p', entry.searchNotice);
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
    const suggested = canReview && (!!entry.instructions || interactionFor(entry.draft) === 'execute');
    container.classList.toggle('task-card', !!record || (latest && suggested));
    if (record) {
      add('strong','Codex · ' + (record.live ? codex.taskStatus || 'Starting…' : record.state));
      if (record.model) add('small', [record.destination, record.model, effortLabels[record.effort]].filter(Boolean).join(' · '));
      if (record.summary) {
        add('p', (record.share === false ? 'Codex only' : 'Included in Guide') + '\n' + record.summary);
        const link = add('button','Link next correction');
        link.title = 'Mark this result unsuccessful and link the next Guide request. No Codex text is shared.';
        link.onclick = () => document.dispatchEvent(new window.CustomEvent('linkCorrection',{detail:record.id}));
        if (record.canShare) {
          const share = add('button', 'Review Work results');
          share.className = 'primary';
          share.disabled = chat.busy || codex.busy || !!handover.pending;
          share.onclick = () => task('finish',{id:record.id});
        }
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
    } else if (canReview) {
      if (entry.dismissed) {
        add('button','Restore proposal').onclick = () => task('dismiss',{index, dismissed:false});
        return;
      }
      const controls = container;
      if (codex.needsLogin || !codex.model) {
        if (!latest) { container.classList.remove('task-card'); return; }
        if (codex.error) add('p',codex.error,controls);
        const connect = add('button',codex.needsLogin ? 'Sign in to Codex' : 'Connect to review in Codex',controls);
        connect.disabled = chat.busy || codex.loading;
        connect.onclick = () => post({type:codex.needsLogin ? 'codexSignIn' : 'codexConnect'});
        return;
      }
      const button = add('button',codex.busy ? 'Codex busy · Review later' : 'Review task →',controls);
      button.className = latest && suggested ? 'primary' : 'review-task';
      button.disabled = chat.busy || codex.busy || !codex.model || !!codex.needsLogin || !!handover.pending;
      if (button.disabled) button.title = handover.pending ? 'Remove attached context first.' :
        chat.busy || codex.busy ? 'Wait for the current task or reply to finish.' : 'Connect to Codex and sign in first.';
      button.onclick = () => task('review',{index});
      if (latest && suggested) add('button','Dismiss').onclick = () => task('dismiss',{index, dismissed:true});
    }
  }

  let selectionId = 0, lastDestination;
  handover.beginTask = data => {
    sending = false;
    lastDestination = undefined;
    draft.value = data.instructions;
    draft.setSelectionRange(0,0);
    el('task-error').textContent = el('task-target').textContent = '';
    el('task-share').checked = true;
    el('task-guidance').checked = false;
    flow.begin(data.items.find(e => e.index === data.index)?.text.slice(5) ?? '',data.instructions,data.project);
    el('task-share').onchange = () => flow.share(el('task-share').checked);
    el('return-notice').textContent = '';
    panel.showModal();
    panel.scrollTop = draft.scrollTop = 0;
  };
  handover.prepareTask = fields => {
    el('task-guidance').checked = false;
    const id = ++selectionId;
    preview = undefined;
    el('task-run').disabled = el('task-check').disabled = true;
    el('task-apply').hidden = true;
    el('task-reset-draft-model').hidden = true;
    el('task-context').textContent = el('task-advice').textContent = el('task-reason').textContent = '';
    el('task-explanation').open = false;
    el('task-explanation').hidden = true;
    editor?.edit('');
    if (fields) {
      if (lastDestination !== fields.destination) flow.destination(fields.destination);
      lastDestination = fields.destination;
      task('prepare', {...fields, selectionId:id});
    }
  };

  function update() {
    if (!editor || !preview) return;
    const advice = editor.advice;
    const model = editor.recommendedModel(advice);
    const suggestion = [model?.id !== editor.model.id && model?.name, effortLabels[advice?.effort]].filter(Boolean).join(' · ');
    el('task-check').hidden = editor.assessmentTrigger !== 'manual' || !!advice;
    el('task-check').disabled = editor.assessmentState === 'checking';
    el('task-advice').textContent = advice?.question || (advice ?
      'Cona suggests ' + suggestion + '.' :
      editor.assessmentState === 'checking' ? 'Checking…' : editor.assessmentState === 'noAdvice' ? 'No suggestion available.' : '');
    const reason = el('task-reason');
    reason.textContent = advice?.effort ?
      [advice.purpose,advice.work,advice.factors?.join(' • ') || advice.reason].filter(Boolean).join(' ') : '';
    el('task-explanation').hidden = !reason.textContent;
    el('task-apply').hidden = !advice?.effort;
    if (advice?.effort) el('task-apply').textContent = (model?.id !== editor.model.id ? 'Use ' : 'Apply ') + suggestion;
    el('task-apply').disabled = sending;
    el('task-reset-draft-model').hidden = !editor.draftModel;
    el('task-reset-draft-model').disabled = sending;
    effort.disabled = sending;
    if (renderedModel !== editor.model) {
      const levels = editor.model.efforts.length ? editor.model.efforts : [''];
      effort.replaceChildren(...levels.map(e => new Option(effortLabels[e] || 'Default', e)));
      el('task-target').textContent = [editor.model.name, preview.cwd, preview.threadId].filter(Boolean).join(' · ');
      renderedModel = editor.model;
    }
    effort.value = editor.effort;
    el('task-run').disabled = sending || !editor.draft.trim() || !flow.valid();
  }
  draft.oninput = () => {
    el('task-guidance').checked = false;
    if (preview) editor.edit(draft.value);
  };
  effort.onchange = () => editor?.select(effort.value);
  el('task-check').onclick = () => editor.checkDraft();
  el('task-apply').onclick = () => editor.apply(editor.advice);
  el('task-reset-draft-model').onclick = () =>
    editor.setContext('codex', editor.baseModel, editor.preferredEffort, editor.candidateModels);
  el('task-cancel').onclick = () => panel.close();
  panel.onclose = () => {
    if (panel.open) return;
    handover.finishTask();
    if (!sending) task('cancel');
    editor?.edit('');
    editor = preview = undefined;
  };
  el('task-run').onclick = () => {
    if (sending || !preview) return;
    sending = true;
    task('run',{id:preview.id, ...flow.fields(), draft:editor.draft, effort:editor.effort,
      ...(editor.draftModel && {modelId:editor.model.id}),
      ...(el('task-guidance').checked && {guidance:true}),
      ...(!el('task-share').checked && {share:false}),
      ...(editor.advice?.effort && {recommendation:editor.advice.effort, applied:editor.applied, checkId:checks.checkId})});
    update();
  };

  function receive(data, trigger) {
    if (data.type === 'workflowState') { flow.receive(data); update(); return true; }
    if (data.type === 'assessmentResult') return checks.receive(data);
    if (data.type === 'taskAccepted') { panel.close(); return true; }
    if (data.type === 'taskError') {
      if (panel.open) { sending = false; update(); el('task-error').textContent = data.error; }
      else handover.receive({type:'handoverError', error:data.error});
      return true;
    }
    if (data.type !== 'taskPreview') return false;
    if (data.token && (data.token !== handover.preview?.token || data.selectionId !== selectionId || !panel.open)) return true;
    const previousEffort = editor?.effort;
    preview = data;
    sending = false;
    const {model, attachment} = data;
    el('task-error').textContent = '';
    /** @type {HTMLDetailsElement} */ (el('task-context').closest('details')).open = false;
    el('task-target').title = data.destination;
    if (!data.token) el('task-share').checked = true;
    el('return-notice').hidden = false;
    const disclosure = 'Includes filenames, command counts and check results.';
    if (el('task-share').checked) el('return-notice').textContent = disclosure;
    el('task-share').onchange = () => {
      flow.share(el('task-share').checked);
      el('return-notice').textContent = el('task-share').checked ? disclosure :
        'Work only. Automation requires sharing.';
    };
    el('task-context').textContent = attachment.text;
    if (!data.token) { draft.value = data.draft; el('task-guidance').checked = false; }
    editor = new Composer({mode:'codex', model, trigger, onChange:update, assess:(context, signal) => {
      const a = getAssessment();
      const step = flow.current();
      const scope = step && step !== context.draft.trim()
        ? {...context,draft:context.draft + '\n\nCurrent milestone · ' + step} : context;
      return checks.assess(scope, signal, trigger, a.enabled, attachment, a.localProvider, a.modelId);
    }});
    renderedModel = undefined;
    editor.candidateModels = data.candidateModels ?? [];
    editor.select(previousEffort ?? preferences['codex.' + model.id]);
    editor.edit(draft.value);
    if (!panel.open) panel.showModal();
    return true;
  }
  return {render, result, receive, invalidate(reason, models) {
    if (!panel.open || !editor) return;
    if (reason === 'catalogue') editor.updateModels(models ?? []);
    else if (!sending) panel.close();
  }};
}
