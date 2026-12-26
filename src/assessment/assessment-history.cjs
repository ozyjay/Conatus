const maxTurns = 4;
const maxMessageLength = 1000;
const omission = '\n…\n';

/** @param {string} message */
function excerpt(message, limit = maxMessageLength) {
  const text = message.trim();
  if (text.length <= limit) return text;
  const available = limit - omission.length;
  const head = Math.ceil(available / 2);
  return text.slice(0, head) + omission + text.slice(-(available - head));
}

/** @param {{draft:string, reply:string, status:string}[]} entries */
function recentAssessmentHistory(entries, limit = maxMessageLength) {
  const recent = [];
  for (let index = entries.length - 1; index >= 0 && recent.length < maxTurns; index--) {
    const { draft, reply, status } = entries[index];
    if (status !== 'completed' || !reply.trim()) continue;
    recent.push({ user: excerpt(draft, limit), assistant: excerpt(reply, limit) });
  }
  return recent.reverse();
}

module.exports = { recentAssessmentHistory };
