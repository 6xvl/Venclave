// A file's hash as Git counts it, and the one it has with LF line ends.
const { createHash } = require('crypto');

const blob = data => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
module.exports = function hash(data) {
  const sha = blob(data);
  if (data.subarray(0, 8000).includes(0) || !data.includes('\r\n')) return { sha, lf: sha };
  return { sha, lf: blob(Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')) };
};
