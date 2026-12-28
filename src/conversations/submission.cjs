const { validImages } = require('./images.cjs');
const { validResponseLength } = require('../../media/response-length.cjs');

/** @typedef {{id: string} | null | undefined} SubmissionModel */

/** @typedef {{draftModel?:(id:string)=>SubmissionModel,
 * send(draft:string, effort:string, attachment:unknown, task:undefined, options:object):boolean}} Session */
/** @typedef {{attachment:unknown, origin?:string, restore():void}} ReviewedContext */

/**
 * Ignore malformed messages. Valid requests need an acknowledgement even if
 * the selected model changed or the destination declined the turn.
 * @param {Record<string, unknown> | null | undefined} message
 * @param {SubmissionModel} chatModel
 * @param {SubmissionModel} codexModel
 * @param {{chat:Session & {tasks?:()=>{id?:string, summary?:unknown}[]}, codex:Session}} sessions
 * @param {{takeAttachment(mode:'chat' | 'codex', id:unknown):ReviewedContext | undefined}} [handover]
 * @param {() => void} [beforeSend]
 * @returns {boolean | undefined}
 */
function submit(message, chatModel, codexModel, sessions, handover, beforeSend) {
  if (message?.type !== 'chatSend' && message?.type !== 'codexSend') return;
  if (typeof message.draft !== 'string' || (!message.draft.trim() && message.images === undefined) ||
      typeof message.effort !== 'string' || !Number.isSafeInteger(message.requestId)) return;
  const { images } = message;
  if (images !== undefined && !validImages(images)) return false;

  const mode = message.type === 'chatSend' ? 'chat' : 'codex';
  const {workMode, responseLength} = message;
  if (responseLength !== undefined && (mode !== 'chat' || !validResponseLength(responseLength))) return false;
  if (workMode !== undefined && (mode !== 'codex' || (workMode !== 'plan' && workMode !== 'goal'))) return false;
  const model = mode === 'chat' ? chatModel : codexModel;
  if (!model) return false;
  const override = message.modelId !== model.id;
  if (override && (message.baseModelId !== model.id || typeof message.modelId !== 'string' ||
      !sessions[mode].draftModel?.(message.modelId))) return false;

  const context = message.attachmentId ? handover?.takeAttachment(mode, message.attachmentId) : undefined;
  if (message.attachmentId && !context) return false;
  beforeSend?.();

  const { recommendation, applied, checkId, correction } = message;
  const linked = mode === 'chat' && correction &&
    sessions.chat.tasks?.().some(task => task.id === correction && task.summary);
  const options = { recommendation, applied, checkId, origin: context?.origin, ...(linked ? { correction } : {}),
    ...(workMode && {workMode}),
    ...(responseLength && {responseLength}),
    ...(images && { images }),
    ...(override && {modelId:message.modelId}) };
  const accepted = sessions[mode].send(message.draft, message.effort, context?.attachment, undefined, options);
  if (!accepted) context?.restore();
  return accepted;
}

module.exports = { submit };
