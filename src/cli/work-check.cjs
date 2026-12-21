const {createAssessments} = require('../assessment/assessment-host.cjs');
const {write} = require('./terminal.cjs');

async function checkWork({tasks,codex,chat,codexStore,handover}, checker, terminal, draft, milestone, signal) {
  const {preview} = tasks;
  const provider = checker();
  const {AssessmentController} = await import('../../media/assessment/assessment-controller.mjs');
  const host = createAssessments({
    webview:{postMessage: message => controller.receive(message)},
    log:{info(){},warn(){}},
    session:codex, chat, tasks, handover, codexStore, metrics:codex.metrics, assessment:provider, getChecker:checker,
  });
  const controller = new AssessmentController(message => {
    if (message.type === 'assessmentLocal') host.recordLocal(message);
    if (message.type === 'assessmentCancel') host.cancelRequest(message);
    if (message.type === 'assessmentRequest') void host.assess(message);
  }, () => 1);
  const {attachment,model} = preview;
  const capabilities = JSON.stringify(codex.draftModels());
  const advice = await controller.assess({
    draft: milestone && milestone !== draft.trim() ? draft + '\n\nCurrent milestone · ' + milestone : draft,
    mode:'codex', model, candidateModels:codex.draftModels(),
  },signal,'manual',!!provider,attachment,provider?.provider,provider?.model);
  if (!tasks.valid(preview)) throw Error('Proposal changed. Review the task again.');
  if (advice?.question) write('Effort Check · ' + advice.question);
  if (!advice?.effort) {
    if (!advice?.question) write('Effort Check · ' + (controller.error ? 'Check unavailable.' : 'No suggestion.'));
    return;
  }
  const target = advice.modelId === undefined ? model : codex.draftModel(advice.modelId);
  if (!target?.efforts.includes(advice.effort)) return;
  write('Effort Check · ' + target.name + ' · ' + advice.effort + '\n' +
    [advice.purpose,advice.work,advice.reason].filter(Boolean).join('\n'));
  const applied = await terminal.confirm('Apply this model and effort to this task? [y/N] ',signal);
  if (!tasks.valid(preview)) throw Error('Proposal changed. Review the task again.');
  if (JSON.stringify(codex.draftModels()) !== capabilities) {
    write('Effort Check · Model options changed. Keeping the selected effort.');
    return;
  }
  return {recommendation:advice.effort,applied,checkId:controller.checkId,
    ...(applied && {effort:advice.effort,modelId:target.id})};
}

module.exports = {checkWork};
