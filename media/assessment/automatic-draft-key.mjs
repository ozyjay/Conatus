/** Compare ordinary prose for automatic checks. Keep literal and formatted drafts exact.
 * @param {string} draft
 */
export function automaticDraftKey(draft) {
  const lines = draft.split('\n');
  const proseCharacters = /^[\p{L}\p{M}\p{N} .,!?'’;\-]*$/u;
  const literalPunctuation = /(?<!\p{L})['’-]|['’-](?!\p{L})|[\p{L}\p{N}]\.[\p{L}\p{N}]/u;
  const identifier = /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}|\p{L}\p{N}|\p{N}\p{L}/u;
  if (lines.some((line, index) => /^ {4}/.test(line) || !proseCharacters.test(line) ||
      literalPunctuation.test(line) || identifier.test(line) ||
      (index < lines.length - 1 && / {2}$/.test(line)))) return draft;
  return lines.map(line => line.trim().replace(/ {2,}/g, ' ').toLowerCase()).join('\n');
}
