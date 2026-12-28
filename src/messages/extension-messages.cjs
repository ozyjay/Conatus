const { assessmentTriggers } = require('../assessment/assessment-host.cjs');
const { validResponseLength } = require('../../media/response-length.cjs');
const preferencePrefix = 'composer.';

function composerPreferences(storage) {
  return Object.fromEntries(storage.keys()
    .filter(key => key.startsWith(preferencePrefix))
    .map(key => [key.slice(preferencePrefix.length), storage.get(key)]));
}

function validPreference(key, value) {
  if (key === 'liveUsage') return ['off', 'text', 'graph'].includes(value);
  if (key === 'workActions') return ['grouped', 'inline', 'hidden'].includes(value);
  if (key === 'spacing') return ['compact', 'comfortable'].includes(value);
  if (key === 'palette') return ['forest', 'ocean', 'plum', 'lagoon', 'indigo', 'rose', 'ember', 'amber', 'slate'].includes(value);
  if (key === 'intensity') return ['rich','subtle'].includes(value);
  if (key === 'font') return ['comic', 'vscode', 'system', 'serif', 'mono'].includes(value);
  if (key === 'fontSize') return ['auto', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22'].includes(value);
  if (key === 'responseLength') return validResponseLength(value);
  if (key === 'selection') return ['manual', 'recommendations'].includes(value);
  if (key === 'checkOnEnter') return typeof value === 'boolean';
  if (['localTrigger', 'chatgptTrigger', 'ollamaTrigger', 'appleTrigger'].includes(key)) return assessmentTriggers.includes(value);
  return typeof key === 'string' && (key === 'chat' || /^codex\..{1,256}$/.test(key)) &&
    typeof value === 'string' && /^[a-z]{1,20}$/.test(value);
}

function createMessageHandler({ conversations, providers, globalState, assessment, post, log, metrics, setShowingMetrics,
  workRequests = /** @type {ReturnType<typeof import('../extension-host/work-requests.cjs').createWorkRequestView> | undefined} */ (undefined) }) {
  const handlers = {
    ...conversations,
    ...providers,
    workRequestSync() { workRequests?.sync(); },
    workRequestResponse(message) { workRequests?.respond(message); },
    usage(message) {
      const visible = message.action !== 'close';
      setShowingMetrics(visible);
      if (visible) return metrics.handle(message);
    },
    composerSync() {
      post({ type: 'composerPreferences', preferences: composerPreferences(globalState) });
    },
    composerPreference({ key, value }) {
      if (!validPreference(key, value)) return;
      if (key === 'responseLength') assessment.responseLength = value;
      return globalState.update(preferencePrefix + key, value)
        .then(undefined, () => log.warn('Could not save the composer preference.'));
    },
  };

  return message => {
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
    if (Object.hasOwn(handlers, message.type)) return handlers[message.type](message);
  };
}

module.exports = { createMessageHandler, preferencePrefix };
