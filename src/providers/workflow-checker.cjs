function workflowChecker(localChecker, assessment) {
  if (localChecker) return localChecker;
  if (assessment?.assessmentEnabled) return {
    provider:'chatgpt', model:assessment.model?.id, assess:(input,signal) => assessment.assess(input,signal),
  };
}

module.exports = {workflowChecker};
