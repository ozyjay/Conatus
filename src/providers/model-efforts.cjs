// OpenAI model capabilities used when a model catalogue omits efforts.
const standardEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const modelEfforts = new Map([
  ...['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-astra'].map(id => /** @type {[string, string[]]} */ ([id, standardEfforts])),
  ...['gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna']
    .map(id => /** @type {[string, string[]]} */ ([id, ['none', ...standardEfforts]])),
  ...['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17'].map(id => /** @type {[string, string[]]} */ ([id, ['none', 'low', 'medium', 'high', 'xhigh']])),
]);

module.exports = { modelEfforts };
