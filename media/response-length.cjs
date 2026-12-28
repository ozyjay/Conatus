const responseLengthLabels = { concise: 'Concise', balanced: 'Balanced', detailed: 'Detailed' };

/** @typedef {keyof typeof responseLengthLabels} ResponseLength */

/** @param {unknown} value @returns {value is ResponseLength} */
function validResponseLength(value) {
  return typeof value === 'string' && Object.hasOwn(responseLengthLabels, value);
}

module.exports = { responseLengthLabels, validResponseLength };
