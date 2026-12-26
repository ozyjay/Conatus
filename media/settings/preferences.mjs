import { byId } from '../sidebar.mjs';
export function createPreferences(saved, post) {
  const preferences = {};
  const assessmentTriggers = { local: 'automatic', chatgpt: 'manual', ollama: 'manual', apple: 'manual' };

  function checkSource(assessment) {
    if (assessment.localProvider) return assessment.localProvider;
    return assessment.enabled ? 'chatgpt' : 'local';
  }

  function savePreference(key, value) {
    preferences[key] = value;
    post({ type: 'composerPreference', key, value });
  }

  function restorePreferences(profile) {
    Object.assign(preferences, { ...profile, ...preferences });
    // Import settings from earlier sidebar sessions once, giving profile choices priority.
    const legacyPreferences = {
      selection: saved.effortSelection,
      chat: saved.selections?.chat,
      localTrigger: saved.assessmentTriggers?.local,
      chatgptTrigger: saved.assessmentTriggers?.chatgpt,
    };
    if (saved.codexSelections?.id) legacyPreferences['codex.' + saved.codexSelections.id] = saved.codexSelections.effort;
    for (const [key, value] of Object.entries(legacyPreferences)) {
      if (value && !Object.hasOwn(preferences, key)) savePreference(key, value);
    }
    assessmentTriggers.local = preferences.localTrigger ?? 'automatic';
    assessmentTriggers.chatgpt = preferences.chatgptTrigger ?? 'manual';
    assessmentTriggers.ollama = preferences.ollamaTrigger ?? 'manual';
    assessmentTriggers.apple = preferences.appleTrigger ?? 'manual';
  }

  return {preferences, assessmentTriggers, checkSource, savePreference, restorePreferences};
}

export function renderRoute({modeInputs, correction, composer, chat, codex}) {
  const isCodex = composer.mode === 'codex';
  const running = {chat: !!chat.busy, codex: !!codex.busy};
  for (const input of modeInputs) {
    const active = running[input.value] ?? false;
    const name = input.value === 'codex' ? 'Work' : 'Guide';
    const label = input.closest('label');
    input.checked = input.value === composer.mode;
    input.setAttribute('aria-label', active ? `${name} — running` : name);
    label?.classList.toggle('is-running', active);
    if (label) label.title = active ? `${name} is running` : name;
  }
  byId('unlink-correction').hidden = !correction;
  const interaction = composer.advice?.interaction;
  const guidedLabel = { discuss: 'Discussion suggested', inspect: 'Research suggested', execute: 'Codex task suggested' };
  const access = chat.access;
  const parts = isCodex
    ? ['Sends to Codex', codex.cwd, codex.threadId || 'New thread']
    : [chat.ollama ? 'Sends to Ollama' : 'Sends to ChatGPT', !access?.web && !access?.files && 'Web and files off', access?.web && 'Web search',
      access?.files && (access.automaticFileChanges ? 'Automatic file changes' : 'Workspace files'),
      access?.skills && 'Skills', chat.root?.split(/[\\/]/).at(-1), (guidedLabel[interaction] ?? 'Suggests next steps')];
  if (!isCodex && chat.ollama) {
    parts.splice(1, 0, composer.draftModel?.name ?? (chat.automaticOllama ? 'Automatic Qwen4' : chat.ollama));
  } else if (composer.draftModel) {
    parts.splice(1, 0, composer.draftModel.name);
  }
  const routeLabel = byId('route-label');
  const route = parts.filter(Boolean).join(' · ');
  if (routeLabel.textContent !== route) routeLabel.textContent = route;
}
