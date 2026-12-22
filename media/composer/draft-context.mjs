const nextStep = /^(?:please )?(?:continue with |proceed (?:to|with) |do |start )?(?:the )?next (?:step|milestone)[.!?]?$/i;

/** @param {{active?:boolean, workflow?:{stage:string, plan?:{pending:string[]}}}} state */
export function approvalMilestone({ active, workflow }) {
  return active && workflow?.stage === 'approval' ? workflow.plan?.pending[0] ?? '' : '';
}

/** @param {string} draft @param {string} pending @param {{id:string}} [attachment] */
export function draftContext(draft, pending, attachment) {
  const milestone = pending && !attachment && nextStep.test(draft.trim()) ? pending : '';
  return {
    milestone,
    attachment,
    assessmentDraft: milestone || draft,
    submission: {
      draft: milestone ? draft + '\n\nCurrent milestone · ' + milestone : draft,
      attachmentId: attachment?.id,
    },
  };
}

/** Only look up conversation history when a check actually starts.
 * @param {ReturnType<typeof draftContext>} context
 * @param {{mode:string, model:object}} target
 * @param {{entries:{status:string, reply:string, startedAt?:number}[], access?:object, streamId?:string}} chat
 * @param {{entries:{status:string, reply:string, startedAt?:number, taskId?:string}[], streamId?:string}} codex
 * @param {boolean} correction
 */
export function assessmentInputs(context, target, chat, codex, correction) {
  const { mode } = target;
  const isGuide = mode === 'chat';
  const session = isGuide ? chat : codex;
  const other = isGuide ? codex : chat;
  let previous = !context.attachment && session.entries?.findLast(entry => entry.status === 'completed');
  if (!context.attachment && session.streamId && session.streamId === other.streamId) {
    const cross = other.entries?.findLast(entry => entry.status === 'completed' && (!isGuide || !('taskId' in entry)));
    if (cross && (!previous || (cross.startedAt ?? 0) > (previous.startedAt ?? 0))) previous = cross;
  }
  return {
    ...target, draft: context.assessmentDraft, correction,
    history: previous ? [{ assistant: previous.reply }] : [],
    access: isGuide ? chat.access : undefined,
  };
}
