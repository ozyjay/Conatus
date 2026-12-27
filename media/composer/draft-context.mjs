/** @param {string} draft @param {{id:string}} [attachment] */
export function draftContext(draft, attachment) {
  return {attachment, assessmentDraft:draft, submission:{draft,attachmentId:attachment?.id}};
}

/** @typedef {{status:string, reply:string, startedAt?:number, taskId?:string}} AssessmentEntry */

/** Only look up conversation history when a check actually starts.
 * @param {ReturnType<typeof draftContext>} context
 * @param {{mode:string, model:object}} target
 * @param {{entries:{status:string, reply:string, startedAt?:number}[], access?:object, streamId?:string}} chat
 * @param {{entries:AssessmentEntry[], streamId?:string, earlierWork?:{entry:AssessmentEntry, startedAt:number}[]}} codex
 * @param {boolean} correction
 */
export function assessmentInputs(context, target, chat, codex, correction) {
  const { mode } = target;
  const isGuide = mode === 'chat';
  const session = isGuide ? chat : codex;
  const other = isGuide ? codex : chat;
  const shared = !!session.streamId && session.streamId === other.streamId;
  /** @param {AssessmentEntry} entry */
  const completed = entry => entry.status === 'completed' && !!entry.reply?.trim();
  /** @param {AssessmentEntry} entry */
  const visibleWork = entry => completed(entry) && (!isGuide || !entry.taskId);
  let previous = context.attachment ? undefined : session.entries?.findLast(completed);
  if (!context.attachment && shared) {
    const cross = other.entries?.findLast(isGuide ? visibleWork : completed);
    if (cross && (!previous || (cross.startedAt ?? 0) > (previous.startedAt ?? 0))) previous = cross;
  }
  if (!context.attachment && (!isGuide || shared)) {
    let latest = previous?.startedAt ?? (previous ? 0 : -Infinity);
    for (const row of codex.earlierWork ?? []) {
      if (row.startedAt <= latest || !visibleWork(row.entry)) continue;
      previous = row.entry;
      latest = row.startedAt;
    }
  }
  return {
    ...target, draft: context.assessmentDraft, correction,
    history: previous ? [{ assistant: previous.reply }] : [],
    access: isGuide ? chat.access : undefined,
  };
}
