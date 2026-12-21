import {byId as el} from '../sidebar.mjs';
import {renderMilestone} from '../conversation/reply-markdown.mjs';
import {effortLabels} from '../assessment/assessment.mjs';

// Read only the Guide proposal being reviewed. Older replies may have just a checklist.
export function suggestedPlan(proposal) {
  const lines = proposal.split(/\r?\n/);
  const steps = lines.filter(line => /^\s*[-*] \[ \] +\S/.test(line));
  if (steps.length < 2) return {pending:'',title:'',goal:''};
  const header = lines.slice(0,lines.indexOf(steps[0])).map(line => line.trim()).filter(Boolean);
  const field = (label, limit) => {
    const values = header.map(line => line.replace(/^\*\*([^*]+?)\*\*/, '$1'))
      .filter(line => line.toLowerCase().startsWith(label));
    if (values.length !== 1) return '';
    const value = values[0].slice(label.length).trim();
    return value.length <= limit ? value : '';
  };
  return {pending:steps.join('\n'),title:field('plan title:',100),goal:field('goal:',4000)};
}

function stageLabel(w) {
  const plan = w.plan;
  const step = plan?.pending.length ? 'milestone ' + (plan.completed.length + 1) + ' of ' +
    (plan.completed.length + plan.pending.length) : '';
  switch (w.stage) {
    case 'working': return 'Work is implementing ' + (step || 'the task');
    case 'committing': return 'Committing the verified milestone locally';
    case 'continuing': return 'Starting ' + step;
    case 'waiting': return 'Work finished · Waiting for Guide to start reviewing';
    case 'checking': return 'Guide is preparing to review Work’s results';
    case 'reviewing': return 'Guide is reviewing ' + (step || 'Work’s results');
    case 'approval': return plan?.last && !plan.last.met
      ? 'Milestone unverified · Review the proposed changes in Guide'
      : 'Awaiting your approval · Review the task in Guide';
    case 'paused': return 'Automation paused';
    case 'complete': return plan ? 'All milestones complete' : 'Goal complete';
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
  return w.plan?.pending[0] || 'Ask Guide for the next task.';
}

export function workflowControls(post, assessment, preferences, update, invalidateTask) {
  const fields = el('flow-fields'), goal = el('flow-goal'), adaptive = el('flow-adaptive');
  const effort = el('flow-effort'), toggle = el('automate'), dialog = el('flow-dialog');
  const localReview = el('flow-local');
  const workAdaptive = el('flow-work-adaptive');
  const budget = el('flow-budget');
  const budgetEffort = el('flow-budget-effort');
  const budgetTokens = el('flow-budget-tokens'), budgetMinutes = el('flow-budget-minutes'), budgetTools = el('flow-budget-tools');
  const policy = el('flow-policy'), commit = el('flow-commit');
  const pending = el('plan-pending'), notes = el('plan-notes'), panel = el('plan');
  let state, version, editing, imported, keepPlan;
  let newRequest = '', newProposal = '';
  let guide, mode;
  function showResult(chat, currentMode) {
    guide = chat;
    mode = currentMode;
    const w = state?.active && state.workflow;
    const warning = el('review-warning');
    warning.hidden = mode !== 'codex' || !['checking','reviewing'].includes(w?.stage) || !el('draft').value.trim();
    const task = w && chat?.tasks?.find(t => t.id === w.task && t.share);
    const result = el('flow-result'), details = el('flow-details');
    result.hidden = !!w?.project || !task || task.live || ['dispatching','running'].includes(task.state);
    if (result.hidden || details.dataset.task !== task.id) details.open = false;
    if (result.hidden) {
      el('flow-outcome').textContent = el('flow-summary').textContent = el('flow-next').textContent = '';
      return;
    }
    details.dataset.task = task.id;
    const review = chat.entries?.findLast(e => e.reviewTask === task.id && e.status === 'completed' && e.decision);
    const outcome = review?.decision === 'blocked' ? review.reply :
      review?.milestone?.evidence || review?.reply?.split('\n\n')[0];
    el('flow-outcome').textContent = outcome ? excerpt(outcome) : task.state;
    el('flow-summary').textContent = task.summary || 'No summary available. Check the task in Work.';
    el('flow-next').textContent = nextAction(w,task,review);
  }
  function remaining() {
    if (editing?.project) return editing.plan?.pending ?? [];
    return pending.value.split(/\r?\n/).map(line => line.trim())
      .filter(line => line && !/^[-*] \[x\]/i.test(line))
      .map(line => line.replace(/^(?:[-*]\s+(?:\[ \]\s*)?|\d+[.)]\s+)/,'').trim());
  }
  const title = el('plan-title');
  function planError() {
    const lines = remaining();
    if (!lines.length && (editing?.plan || title.value.trim() || notes.value.trim() || pending.value.trim())) return 'Enter a remaining milestone.';
    if (lines.length + (editing?.plan?.completed.length ?? 0) > 30 || lines.some(line => !line || line.length > 300))
      return 'Use up to 30 milestones of 1–300 characters each.';
    return '';
  }
  const action = (action, config) => post({type:'workflow',action,id:state.workflow.id,config});
  const config = () => ({version, goal:editing?.project ? editing.goal : goal.value.trim(),adaptive:adaptive.checked,effort:effort.value,
    ...(!editing?.project && title.value.trim() && {planTitle:title.value.trim()}),
    ...(localReview.checked && {localReview:true}),
    ...(commit.checked && {commitMilestones:true}),
    ...(policy.value === 'complete' && {runUntilComplete:true}),
    ...(policy.value === 'complete' && workAdaptive.checked && {adaptiveWork:true}),
    ...(budget.checked && {workBudget:{maxEffort:budgetEffort.value,
      tokens:budgetTokens.valueAsNumber,minutes:budgetMinutes.valueAsNumber,tools:budgetTools.valueAsNumber}}),
    ...(editing?.plan && {planTask:editing.task}),
    ...(remaining().length && {plan:{pending:remaining(),notes:editing?.project ? editing.plan.notes : notes.value.trim()}})});
  const valid = () => version === state?.version && !!state?.env.model && !!goal.value.trim() && !planError() &&
    (!budget.checked || [budgetTokens,budgetMinutes,budgetTools].every(input => input.value && input.checkValidity()));

  const current = () => toggle.checked && !planError() ? remaining()[0] : undefined;
  let lastMilestone;
  function refresh() {
    const step = current();
    if (lastMilestone !== step) {
      lastMilestone = step;
      invalidateTask();
    }
    fields.hidden = !dialog.open && !toggle.checked;
    effort.setAttribute('aria-label', adaptive.checked ? 'Fallback effort' : 'Guide review effort');
    el('flow-effort-label').textContent = adaptive.checked ? 'Fallback effort' : 'Guide review effort';
    const canContinue = !dialog.open && toggle.checked && remaining().length > 0;
    el('flow-policy-field').hidden = !canContinue;
    el('flow-commit-field').hidden = !canContinue;
    if (!canContinue) commit.checked = false;
    if (!canContinue) policy.value = 'review';
    el('flow-work-field').hidden = policy.value !== 'complete';
    if (policy.value !== 'complete') workAdaptive.checked = false;
    el('flow-budget-field').hidden = !workAdaptive.checked;
    if (!workAdaptive.checked) budget.checked = false;
    el('flow-budget-limits').hidden = !budget.checked;
    const steps = policy.value === 'complete' ? remaining().join(' → ') : remaining()[0];
    renderMilestone(el('project-step'), editing?.project ? editing.project.name + ' · ' : '', editing?.project ? steps : '');
    el('flow-policy-info').textContent = policy.value === 'complete'
      ? budget.checked ? 'Conatus checks limits between requests and pauses if usage is unavailable.'
        : workAdaptive.checked ? 'Local rules choose effort after this run. Review corrections.'
        : 'Verified steps continue with the same model and effort. Review corrections.'
      : 'You approve each run.';
    el('project-notice').hidden = !remaining().length;
    el('plan-warning').textContent = planError();
    el('plan-count').textContent = remaining().length ? '· ' + remaining().length + ' remaining' : '· Optional';
    const env = state?.env;
    const canVerify = !dialog.open && toggle.checked && remaining().length > 1 &&
      env?.files && ['apple','ollama'].includes(env.checker);
    el('flow-local-field').hidden = !canVerify;
    if (!canVerify) localReview.checked = false;
    el('flow-verifier').textContent = canVerify ? env.checkModel : '';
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

  function setup(w, initial, proposal = '') {
    policy.value = 'review';
    commit.checked = localReview.checked = false;
    editing = w;
    el('goal-field').hidden = el('plan-editor').hidden = !!w?.project;
    el('project-step').hidden = !w?.project;
    const suggested = suggestedPlan(proposal);
    pending.value = w?.plan?.pending.join('\n') ?? suggested.pending;
    title.value = w ? '' : suggested.title;
    notes.value = w?.plan?.notes ?? '';
    el('plan-editor').open = !!pending.value;
    version = state?.version;
    const model = assessment().chatModel;
    const levels = model?.efforts?.length ? model.efforts : [''];
    effort.replaceChildren(...levels.map(e => new Option(effortLabels[e] || 'Model default',e)));
    const selected = w?.effort ?? preferences.chat;
    effort.value = levels.includes(selected) ? selected : model?.defaultEffort ?? levels[0];
    const fallbackGoal = /^(?:okay|ok|great|fantastic|thanks|what.?s next|go ahead|continue|do it)\b.{0,32}$/i.test(initial.trim()) ? '' : initial.slice(0,4000);
    goal.value = w?.goal ?? (suggested.goal || fallbackGoal);
    adaptive.checked = !!w?.adaptive;
    refresh();
  }

  function previewFollowUps() {
    el('flow-share-later').checked = false;
    el('flow-recovery').hidden = !editing.plan;
    el('flow-follow-ups').hidden = !state.followUps?.length;
    el('flow-summaries').textContent = state.followUps?.join('\n\n') ?? '';
  }

  function edit() {
    if (state.workflow.stage !== 'paused') action('pause');
    el('flow-edit-fields').append(fields);
    dialog.showModal();
    setup(state.workflow,'');
    previewFollowUps();
    (editing.project ? effort : goal).focus();
  }
  el('project-plans').onclick = () => post({type:'workflow',action:'plans'});
  el('flow-edit').onclick = () => state.workflow.project ? action('openPlan') : edit();
  el('flow-pause').onclick = () => state.workflow.stage === 'paused' ? edit() : action('pause');
  el('flow-end').onclick = () => action('end');
  el('flow-cancel').onclick = () => dialog.close();
  el('flow-resume').onclick = () => {
    if (!valid()) return;
    action('resume',{...config(), ...(el('flow-share-later').checked && {followUps:state.followUps})});
    dialog.close();
  };
  dialog.onclose = () => { el('automation').append(fields); fields.hidden = true; };
  el('plan-export').onclick = () => action('export');
  el('plan-draft').onclick = () => {
    const draft = el('draft'), step = state?.workflow?.plan?.pending[0];
    if (draft.value || !step) return;
    draft.value = step;
    draft.dispatchEvent(new window.Event('input'));
    draft.focus();
  };
  policy.onchange = () => {
    commit.checked = policy.value === 'complete';
    refresh();
  };
  workAdaptive.onchange = toggle.onchange = adaptive.onchange = goal.oninput = title.oninput = pending.oninput = notes.oninput = refresh;
  budget.onchange = budgetTokens.oninput = budgetMinutes.oninput = budgetTools.oninput = refresh;
  function renderPlan(w) {
    const plan = w?.plan;
    if (panel.dataset.workflow !== w?.id) panel.open = false;
    panel.dataset.workflow = w?.id ?? '';
    panel.hidden = !plan;
    const list = el('plan-items');
    list.replaceChildren();
    if (!plan) {
      panel.open = false;
      el('plan-summary').textContent = el('plan-decisions').textContent = '';
      return;
    }
    const done = plan.completed.length, total = done + plan.pending.length;
    el('plan-progress').max = total;
    el('plan-progress').value = done;
    el('plan-progress').setAttribute('aria-valuetext',done + ' of ' + total + ' milestones met');
    renderMilestone(el('plan-summary'), done + '/' + total + ' milestones met · ', plan.pending[0] ?? 'Plan complete');
    el('plan-decisions').textContent = plan.notes ? 'Decisions and dependencies · ' + plan.notes : '';
    el('plan-draft').hidden = !plan.pending.length || w.stage !== 'approval';
    if (w.project) return;
    for (const [index,title] of [...plan.completed.map(step => step.title),...plan.pending].entries()) {
      const item = document.createElement('li');
      renderMilestone(item, index < done ? '✓ ' : index === done ? 'Next · ' : '', title);
      if (index === done) item.setAttribute('aria-current','step');
      const record = plan.completed[index] ?? (index === done && plan.last);
      if (record) {
        const detail = document.createElement('p');
        detail.textContent = record.evidence + '\nDocumentation · ' + record.documentation;
        item.append(detail);
      }
      list.append(item);
    }
  }
  return {
    showResult,
    begin(request, proposal, project) {
      keepPlan = false;
      imported = project;
      newRequest = request;
      newProposal = proposal;
      const w = project ?? (state?.active && state.workflow.stage !== 'complete' ? state.workflow : undefined);
      toggle.checked = !!project || w?.stage === 'approval';
      toggle.disabled = !state?.env.model;
      setup(w,request,proposal);
    },
    destination(value) {
      if (imported) return;
      const previous = keepPlan;
      keepPlan = value === 'checkpoint';
      if (keepPlan || previous) {
        const enabled = el('task-share').checked && !!state?.env.model;
        toggle.disabled = keepPlan || !enabled;
        toggle.checked = enabled && (keepPlan || (value === 'current' && state.workflow.stage === 'approval'));
        setup(keepPlan || value === 'current' ? state.workflow : undefined,newRequest,newProposal);
      } else if (value !== 'current' && state?.active && editing) {
        toggle.checked = false;
        setup(undefined,newRequest,newProposal);
      } else if (value === 'current' && !editing && state?.active && state.workflow.stage !== 'complete') {
        setup(state.workflow,'');
      }
    },
    share(enabled) {
      toggle.disabled = keepPlan || !enabled || !state?.env.model;
      if (keepPlan) toggle.checked = enabled && !!state?.env.model;
      if (!enabled) toggle.checked = false;
      refresh();
    },
    current,
    valid:() => toggle.checked ? valid() : !keepPlan,
    fields:() => toggle.checked ? {automation:config()} : {},
    receive(data) {
      state = data;
      showResult(guide,mode);
      const w = data.active ? data.workflow : undefined;
      el('workflow').hidden = !w || !data.active;
      if (dialog.open) {
        if (!w || data.version !== version || w.id !== editing?.id || w.task !== editing?.task) dialog.close();
        else if ((data.followUps?.join('\n\n') ?? '') !== el('flow-summaries').textContent) previewFollowUps();
      }
      if (el('task').open && version !== data.version) {
        toggle.checked = false;
        toggle.disabled = true;
        fields.hidden = true;
        el('task-error').textContent = 'Guide settings changed. Reopen review to automate.';
      }
      renderPlan(w);
      if (!w) return;
      el('flow-edit').textContent = w.project ? 'Open plan' : 'Edit plan';
      el('plan-export').hidden = el('plan-items').hidden = el('plan-decisions').hidden = !!w.project;
      el('flow-title').textContent = el('flow-title').title = w.goal;
      const stage = el('flow-stage');
      stage.dataset.stage = w.stage;
      const label = stageLabel(w);
      if (stage.textContent !== label) stage.textContent = label;
      el('flow-info').textContent = [w.reason, w.lastCommit && 'Committed ' + w.lastCommit, data.commitMilestones && 'Local commits on', data.runUntilComplete && 'Run until complete', w.count + (w.count === 1 ? ' Work run completed' : ' Work runs completed')].filter(Boolean).join(' · ');
      el('flow-pause').textContent = w.stage === 'paused' ? (/retry/i.test(w.reason) ? 'Retry review' : 'Resume') : 'Pause';
      el('flow-pause').hidden = !!w.unavailable || w.stage === 'complete';
      el('flow-edit').hidden = !w.project && w.stage === 'complete';
    },
  };
}
