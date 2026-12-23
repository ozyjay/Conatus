import {byId as el} from '../sidebar.mjs';
import {effortLabels} from '../assessment/assessment.mjs';

function stageLabel(w) {
  switch (w.stage) {
    case 'working': return 'Work is implementing the task';
    case 'waiting': return 'Work finished · Waiting for Guide to start reviewing';
    case 'checking': return 'Guide is preparing to review Work’s results';
    case 'reviewing': return 'Guide is reviewing Work’s results';
    case 'approval': return 'Awaiting your approval · Review the task in Guide';
    case 'paused': return 'Automation paused';
    case 'complete': return 'Goal complete';
    default: return '';
  }
}

function excerpt(text) {
  const line = text.replace(/\s+/g,' ').trim();
  return line.length > 120 ? line.slice(0,119).trimEnd() + '…' : line;
}

function nextAction(w, task, review) {
  if (task.state !== 'completed') return 'Open Work to check what happened before continuing.';
  if (w.stage === 'complete') return 'Check the final report below, then select End to close automation.';
  if (review?.decision === 'blocked') return 'Answer the question in Guide before continuing.';
  if (w.stage === 'paused') return 'Check the pause reason, then resume when ready.';
  if (w.stage !== 'approval') return 'Wait for Guide to review the result.';
  if (review?.dismissed) return 'Restore the proposal below or ask Guide for a different task.';
  if (review?.instructions) {
    const label = review.decision === 'correct' ? 'Review the correction' : 'Review the next task';
    return label + ' · ' + excerpt(review.instructions);
  }
  return 'Ask Guide for the next task.';
}

export function workflowControls(post, assessment, preferences, update) {
  const fields = el('flow-fields'), goal = el('flow-goal'), adaptive = el('flow-adaptive');
  const effort = el('flow-effort'), toggle = el('automate'), dialog = el('flow-dialog');
  let state, version, editing;
  let newRequest = '';
  let guide, mode;
  function showResult(chat, currentMode) {
    guide = chat;
    mode = currentMode;
    const w = state?.active && state.workflow;
    const warning = el('review-warning');
    warning.hidden = mode !== 'codex' || !['checking','reviewing'].includes(w?.stage) || !el('draft').value.trim();
    const task = w && chat?.tasks?.find(t => t.id === w.task && t.share);
    const result = el('flow-result'), details = el('flow-details');
    result.hidden = !task || task.live || ['dispatching','running'].includes(task.state);
    if (result.hidden || details.dataset.task !== task.id) details.open = false;
    if (result.hidden) {
      el('flow-outcome').textContent = el('flow-summary').textContent = el('flow-next').textContent = '';
      return;
    }
    details.dataset.task = task.id;
    const review = chat.entries?.findLast(e => e.reviewTask === task.id && e.status === 'completed' && e.decision);
    const outcome = review?.decision === 'blocked' ? review.reply :
      review?.reply?.split('\n\n')[0];
    el('flow-outcome').textContent = outcome ? excerpt(outcome) : task.state;
    el('flow-summary').textContent = task.summary || 'No summary available. Check the task in Work.';
    el('flow-next').textContent = nextAction(w,task,review);
  }
  const action = (action, config) => post({type:'workflow',action,id:state.workflow.id,config});
  const config = () => ({version,goal:goal.value.trim(),adaptive:adaptive.checked,effort:effort.value});
  const valid = () => version === state?.version && !!state?.env.model && !!goal.value.trim();

  function refresh() {
    fields.hidden = !dialog.open && !toggle.checked;
    const label = adaptive.checked ? 'Fallback effort' : 'Guide review effort';
    effort.setAttribute('aria-label',label);
    el('flow-effort-label').textContent = label;
    const env = state?.env;
    if (env) {
      el('flow-access').textContent = [env.local ? 'Ollama' : 'ChatGPT · Uses your plan',env.model,
        env.web && 'Web search',env.files && 'Workspace reads',env.skills && 'Repository skills'].filter(Boolean).join(' · ');
      el('flow-check-info').textContent = adaptive.checked ?
        'Review check · ' + [env.checker,env.checkModel].filter(Boolean).join(' · ') +
        (env.checker === 'chatgpt' ? ' · Uses your plan' : '') : '';
    }
    el('flow-resume').disabled = !valid();
    update();
  }

  function setup(w, initial) {
    editing = w;
    version = state?.version;
    const model = assessment().chatModel;
    const levels = model?.efforts?.length ? model.efforts : [''];
    effort.replaceChildren(...levels.map(e => new Option(effortLabels[e] || 'Model default',e)));
    const selected = w?.effort ?? preferences.chat;
    effort.value = levels.includes(selected) ? selected : model?.defaultEffort ?? levels[0];
    const fallbackGoal = /^(?:okay|ok|great|fantastic|thanks|what.?s next|go ahead|continue|do it)\b.{0,32}$/i.test(initial.trim()) ? '' : initial.slice(0,4000);
    goal.value = w?.goal ?? fallbackGoal;
    adaptive.checked = !!w?.adaptive;
    refresh();
  }

  function edit() {
    if (state.workflow.stage !== 'paused') action('pause');
    el('flow-edit-fields').append(fields);
    dialog.showModal();
    setup(state.workflow,'');
    goal.focus();
  }
  el('flow-edit').onclick = edit;
  el('flow-pause').onclick = () => state.workflow.stage === 'paused' ? edit() : action('pause');
  el('flow-end').onclick = () => action('end');
  el('flow-cancel').onclick = () => dialog.close();
  el('flow-resume').onclick = () => {
    if (!valid()) return;
    action('resume',config());
    dialog.close();
  };
  dialog.onclose = () => { el('automation').append(fields); fields.hidden = true; };
  toggle.onchange = adaptive.onchange = goal.oninput = refresh;
  return {
    showResult,
    begin(request) {
      newRequest = request;
      const w = state?.active && state.workflow.stage !== 'complete' ? state.workflow : undefined;
      toggle.checked = w?.stage === 'approval';
      toggle.disabled = !state?.env.model;
      setup(w,request);
    },
    destination(value) {
      if (value !== 'current' && editing) {
        toggle.checked = false;
        setup(undefined,newRequest);
      } else if (value === 'current' && !editing && state?.active && state.workflow.stage !== 'complete') {
        setup(state.workflow,'');
      }
    },
    share(enabled) {
      toggle.disabled = !enabled || !state?.env.model;
      if (!enabled) toggle.checked = false;
      refresh();
    },
    valid:() => !toggle.checked || valid(),
    fields:() => toggle.checked ? {automation:config()} : {},
    receive(data) {
      state = data;
      showResult(guide,mode);
      const w = data.active ? data.workflow : undefined;
      el('workflow').hidden = !w || !data.active;
      if (dialog.open) {
        if (!w || data.version !== version || w.id !== editing?.id || w.task !== editing?.task) dialog.close();
      }
      if (el('task').open && version !== data.version) {
        toggle.checked = false;
        toggle.disabled = true;
        fields.hidden = true;
        el('task-error').textContent = 'Guide settings changed. Reopen review to automate.';
      }
      if (!w) return;
      el('flow-title').textContent = el('flow-title').title = w.goal;
      const stage = el('flow-stage');
      stage.dataset.stage = w.stage;
      const label = stageLabel(w);
      if (stage.textContent !== label) stage.textContent = label;
      el('flow-info').textContent = [w.reason, w.count + (w.count === 1 ? ' Work run completed' : ' Work runs completed')].filter(Boolean).join(' · ');
      el('flow-pause').textContent = w.stage === 'paused' ? (/retry/i.test(w.reason) ? 'Retry review' : 'Resume') : 'Pause';
      el('flow-pause').hidden = w.stage === 'complete';
      el('flow-edit').hidden = w.stage === 'complete';
    },
  };
}
