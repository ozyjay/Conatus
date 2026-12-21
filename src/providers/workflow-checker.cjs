const apple = require('./apple-assessment.cjs');
const {briefWithOllama} = require('./ollama-assessment.cjs');

function workflowChecker(localChecker, assessment) {
  if (localChecker) return {
    ...localChecker,
    verify: localChecker.provider === 'apple' ? apple.brief :
      (prompt,text,signal,onUsage) => briefWithOllama(localChecker.model,prompt,text,'',signal,onUsage),
  };
  if (assessment?.assessmentEnabled) return {
    provider:'chatgpt', model:assessment.model?.id, assess:(input,signal) => assessment.assess(input,signal),
  };
}

module.exports = {workflowChecker};
