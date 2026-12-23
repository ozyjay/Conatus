const { maxImages, maxImageBytes, imageTypes } = require('../../media/image-limits.cjs');

/** @param {unknown} value @returns {value is string[]} */
function validImages(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxImages) return false;
  let total = 0;
  for (const url of value) {
    if (typeof url !== 'string' || url.length > 4 * Math.ceil(maxImageBytes / 3) + 32) return false;
    const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!match || !imageTypes.includes(match[1]) || match[2].length % 4) return false;
    const bytes = Buffer.from(match[2], 'base64');
    total += bytes.length;
    if (total > maxImageBytes) return false;
    const signature = bytes.subarray(0, 8).toString('hex');
    const matchesType = match[1] === 'image/png' ? signature === '89504e470d0a1a0a'
      : match[1] === 'image/jpeg' ? signature.startsWith('ffd8ff')
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!matchesType) return false;
  }
  return true;
}

module.exports = { validImages };
