import { byId } from '../sidebar.mjs';
import { effortLabels } from '../assessment/assessment.mjs';
import { responseLengthLabels, validResponseLength } from '../response-length.cjs';
import { renderReply } from './reply-markdown.mjs';

const turnPhases = { unknown:'Outcome unknown', inProgress: 'Running', interrupted: 'Stopped', failed: 'Failed' };
const activityStatuses = {
  inProgress: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  declined: 'Declined',
  interrupted: 'Stopped',
  incomplete: 'Incomplete',
};
const starterDrafts = {
  chat: [
    ['Compare two explanations', 'Compare two ways to explain caching to a beginner.'],
    ['Draft a project update', 'Help me draft a short project update that covers progress, blockers and next steps.'],
  ],
  codex: [
    ['Explore the codebase', 'Explain how this repository is organised and where the main entry points are.'],
    ['Investigate a flaky test', 'Find out why tests sometimes fail when run together.'],
  ],
};

function renderActivity(details, activities, inline = false) {
  details.hidden = !activities.length;
  if (details.hidden) return;
  const summary = details.querySelector('summary');
  const list = details.querySelector('.activity-items');
  const inProgress = activities.filter(activity => activity.status === 'inProgress').length;
  const count = activities.length + (activities.length === 1 ? ' action' : ' actions');
  const outcomes = inline ? ['failed','declined','interrupted','incomplete'].flatMap(status => {
    const number = activities.filter(activity => activity.status === status).length;
    return number ? [number + ' ' + activityStatuses[status].toLowerCase()] : [];
  }) : [];
  const kinds = inline ? [['command','command'],['files','file change'],['tool','tool call']].flatMap(([kind,label]) => {
    const number = activities.filter(activity => activity.kind === kind).length;
    return number ? [number + ' ' + label + (number === 1 ? '' : 's')] : [];
  }) : [];
  const current = inline && activities.findLast(activity => activity.status === 'inProgress')?.lines[0];
  const summaryText = [kinds.join(', ') || count, inProgress && inProgress + ' in progress', ...outcomes,
    current && (current.length > 90 ? current.slice(0, 89) + '…' : current)]
    .filter(Boolean).join(' · ');
  if (summary.textContent !== summaryText) summary.textContent = summaryText;

  for (const [index, activity] of activities.entries()) {
    let row = list.children[index];
    if (!row) {
      row = document.createElement('li');
      row.append(document.createElement('p'), document.createElement('code'));
      list.append(row);
    }
    row.dataset.status = activity.status;
    const type = activity.kind === 'command' ? 'Command' : activity.kind === 'tool' ? 'Tool' : 'File change';
    const status = activityStatuses[activity.status] ?? activityStatuses.incomplete;
    const exitCode = activity.exitCode ? ' · Exit ' + activity.exitCode : '';
    const label = type + ' · ' + status + exitCode;
    const text = activity.lines.join('\n');
    if (row.firstElementChild.textContent !== label) row.firstElementChild.textContent = label;
    if (row.lastElementChild.textContent !== text) row.lastElementChild.textContent = text;
  }
  while (list.children.length > activities.length) list.lastElementChild.remove();
}

function renderTurnContent(item, entry, actionDisplay) {
  const grouped = item.querySelector('.turn-activity');
  const flatReply = item.querySelector('.turn-reply');
  const inline = item.querySelector('.turn-inline');
  const reply = entry.reply ?? '';
  const streaming = entry.status === 'inProgress';
  const breaks = entry.replyBreaks ?? [];
  const activities = entry.activities ?? [];
  const canInterleave = activities.length > 0 && (breaks.at(-1) ?? 0) === reply.length &&
    activities.every(activity => Number.isSafeInteger(activity.afterReply) &&
      activity.afterReply >= 0 && activity.afterReply <= breaks.length);
  const showInline = actionDisplay === 'inline' && canInterleave;
  inline.hidden = !showInline;
  renderActivity(grouped, actionDisplay === 'hidden' || showInline ? [] : activities);
  if (!showInline) {
    renderReply(flatReply, entry.reviewTask && streaming ? 'Reviewing progress…' : reply, streaming);
    return;
  }
  renderReply(flatReply);

  const byPosition = new Map();
  for (const activity of activities) {
    const position = activity.afterReply;
    if (!byPosition.has(position)) byPosition.set(position, []);
    byPosition.get(position).push(activity);
  }
  const existing = new Map([...inline.children].map(node => [node.getAttribute('data-block'),node]));
  let index = 0;
  function block(key, make) {
    const node = existing.get(key) ?? make();
    existing.delete(key);
    node.setAttribute('data-block', key);
    if (inline.children[index] !== node) inline.insertBefore(node, inline.children[index] ?? null);
    index++;
    return node;
  }
  for (let position = 0; position <= breaks.length; position++) {
    const actions = byPosition.get(position);
    if (actions) {
      const disclosure = block('actions-' + position, () => {
        const node = grouped.cloneNode(true);
        node.removeAttribute('open');
        node.querySelector('ol').replaceChildren();
        return node;
      });
      renderActivity(disclosure, actions, true);
    }
    if (position < breaks.length) {
      const start = position === 0 ? 0 : breaks[position - 1] + 2;
      const body = block('reply-' + position, () => {
        const node = document.createElement('div');
        node.className = 'turn-reply';
        return node;
      });
      renderReply(body, reply.slice(start, breaks[position]), streaming);
    }
  }
  for (const node of existing.values()) node.remove();
}

export function createConversation({composer, handover, research, draftField, persist, isPending, post, switchMode}) {
  const conversation = byId('conversation');
  const turns = byId('turns');
  byId('panes').addEventListener('click', event => {
    const link = /** @type {HTMLAnchorElement} */ (/** @type {Element} */ (event.target).closest('a[data-workspace-file]'));
    if (!link) return;
    event.preventDefault();
    post({ type: 'openWorkspaceFile', path: link.dataset.workspaceFile });
  });
  const turnTemplate = byId('turn-template');
  const welcome = byId('welcome');
  const welcomeIcon = byId('welcome-icon');
  const welcomeTitle = byId('welcome-title');
  const welcomeDescription = byId('welcome-description');
  const starters = byId('starters');
  const followButton = byId('follow-active');
  let following = true;
  function follow() {
    if (following && conversation.clientHeight) conversation.scrollTop = conversation.scrollHeight;
  }
  conversation.addEventListener('scroll', () => {
    if (!conversation.clientHeight) return;
    following = conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop <= 2;
    followButton.hidden = following;
  });
  followButton.onclick = () => {
    following = true;
    followButton.hidden = true;
    conversation.focus({preventScroll:true});
    follow();
  };
  // Streaming, diagrams and resizing the composer can all move the bottom.
  if (window.ResizeObserver) {
    const observer = new window.ResizeObserver(follow);
    observer.observe(turns);
    observer.observe(conversation);
  }
  let renderedMode;
  let renderedConversation;

  function updateControls() {
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (turns.querySelectorAll('.restore-draft:not([hidden])'))) {
      button.disabled = !!composer.draft.trim() || !!composer.images.length || !!isPending();
    }
    starters.hidden = !!composer.draft.trim() || !!composer.images.length;
  }

  function renderConversation({chat, codex, workActions}) {
    const isCodex = composer.mode === 'codex';
    const entries = [
      ...chat.entries.map((entry, index) => ({entry, index, work:false, startedAt:entry.startedAt ?? chat.firstAt ?? 0})),
      ...(codex.earlierWork ?? []).map(row => ({...row, index:-1, work:true})),
      ...codex.entries.map((entry, index) => ({entry, index, work:true, startedAt:entry.startedAt ?? codex.firstAt ?? 0})),
    ].sort((a, b) => a.startedAt - b.startedAt);
    const modeChanged = renderedMode !== composer.mode;
    const streamId = chat.streamId ?? codex.streamId;
    if (renderedConversation !== streamId) {
      renderedConversation = streamId;
      following = true;
      followButton.hidden = true;
      turns.replaceChildren();
    }
    welcome.hidden = entries.length > 0;
    if (modeChanged) {
      renderedMode = composer.mode;
      welcomeIcon.dataset.mode = renderedMode;
      welcomeTitle.textContent = isCodex ? 'Work with Cona' : 'Ask Cona';
      welcomeDescription.textContent = isCodex
        ? 'Ask about your codebase or describe a change for Codex to make.'
        : 'Discuss an idea, research a question or plan a change.';
      starters.replaceChildren();
      for (const [label, draft] of starterDrafts[renderedMode]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'starter';
        button.textContent = label;
        button.addEventListener('click', () => {
          if (composer.draft.trim()) return;
          draftField.value = draft;
          draftField.focus();
          composer.edit(draft);
          persist();
        });
        starters.append(button);
      }
    }

    const existing = new Map([...turns.children].map(item => [/** @type {HTMLElement} */ (item).dataset.turnId, item]));
    for (const [position, {entry, index, work}] of entries.entries()) {
      const id = entry.id ?? (work ? 'work/' : 'guide/') + index;
      let item = /** @type {HTMLElement} */ (existing.get(id));
      if (!item) {
        item = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (turnTemplate.content.firstElementChild).cloneNode(true));
        item.dataset.turnId = id;
      }
      existing.delete(id);
      if (turns.children[position] !== item) turns.insertBefore(item, turns.children[position] ?? null);
      handover.turn(item, entry, index, work ? 'codex' : 'chat');
      const target = {mode:work ? 'codex' : 'chat', streamId:work ? codex.streamId : chat.streamId, turnId:entry.id};
      const copyPrompt = /** @type {HTMLButtonElement} */ (item.querySelector('.copy-prompt'));
      copyPrompt.hidden = !entry.draft?.trim();
      copyPrompt.onclick = () => post({type:'copyTurn', ...target, part:'prompt'});
      const copyResponse = /** @type {HTMLButtonElement} */ (item.querySelector('.copy-response'));
      copyResponse.hidden = !entry.reply?.trim() || !!(entry.reviewTask && entry.status === 'inProgress');
      copyResponse.onclick = () => post({type:'copyTurn', ...target, part:'response'});
      const deletePrompt = /** @type {HTMLButtonElement} */ (item.querySelector('.delete-prompt'));
      deletePrompt.disabled = !!(chat.busy || codex.busy);
      deletePrompt.onclick = () => {
        if (!isPending()) post({type:'deleteTurn', ...target});
      };
      const draft = /** @type {HTMLElement} */ (item.querySelector('.turn-draft'));
      const display = entry.reviewTask ? 'Automatic review · ' + entry.draft
        : entry.goalContinuation ? 'Continuing goal' : entry.draft;
      if (draft.textContent !== display) draft.textContent = display;
      draft.hidden = !display;
      const images = /** @type {HTMLElement} */ (item.querySelector('.turn-images'));
      images.hidden = !entry.imageCount;
      const imageLabel = entry.imageCount === 1 ? '1 pasted image' : entry.imageCount + ' pasted images';
      if (!images.hidden && images.textContent !== imageLabel) images.textContent = imageLabel;
      item.dataset.status = entry.status ?? '';
      const provider = entry.localReview ? 'Local review' : entry.ollama ? 'Ollama' : work ? 'Codex' : 'ChatGPT';
      const phase = entry.status === 'completed' ? provider : turnPhases[entry.status] ?? 'Saved locally';
      const model = entry.localReview ? entry.modelId : entry.ollama ?? entry.modelId;
      const effort = entry.localReview ? undefined : effortLabels[entry.effort] ?? 'Default effort';
      const length = !work && validResponseLength(entry.responseLength) && responseLengthLabels[entry.responseLength];
      const metadata = /** @type {HTMLElement} */ (item.querySelector('.turn-meta'));
      const label = [work ? 'Work' : 'Guide', entry.workMode === 'plan' ? 'Plan' : entry.workMode === 'goal' ? 'Goal' : '',
        phase, model, effort, effort && entry.fallback && 'Fallback effort', length].filter(Boolean).join(' · ');
      if (metadata.textContent !== label) metadata.textContent = label;
      renderTurnContent(item, entry, work ? workActions : 'grouped');
      if (!work) research.result(item.querySelector('.research-result'), entry, index, chat, codex);
      const error = /** @type {HTMLElement} */ (item.querySelector('.turn-error'));
      if (error.textContent !== (entry.error ?? '')) error.textContent = entry.error ?? '';
      error.hidden = !entry.error;
      const restore = /** @type {HTMLButtonElement} */ (item.querySelector('.restore-draft'));
      restore.hidden = !work || entry.status !== 'failed' || !entry.draft.trim();
      restore.disabled = !!composer.draft.trim() || !!composer.images.length || !!isPending();
      restore.title = entry.imageCount ? 'Paste the images again after restoring the draft' : '';
      restore.onclick = restore.hidden ? null : () => {
        if (composer.draft.trim() || composer.images.length || isPending()) return;
        if (composer.mode !== 'codex') switchMode('codex');
        draftField.value = entry.draft;
        draftField.focus();
        composer.edit(entry.draft);
        persist();
      };
    }
    for (const item of existing.values()) {
      if (item.contains(document.activeElement)) conversation.focus({preventScroll:true});
      item.remove();
    }
    follow();
  }

  return {renderConversation, updateControls};
}
