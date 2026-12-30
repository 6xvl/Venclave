const fs = require('node:fs');
const path = require('node:path');

const sensitive = /(?:private|^\.|secret|credential|login|(?:^|[-_.])auth(?:[-_.]|$)|cookies|storage[-_.]?state|keychain|token|password|(?:^|[-_.])keys?(?:[-_.]|$)|^id_(?:rsa|dsa|ecdsa|ed25519)|\.(?:pem|key|pfx|p12|kdbx|crt)$)/i;
const windows = value => /[\\/]/.test(value) && !value.startsWith('\\\\') && !/[\x00-\x1f:*?]/.test(value.replace(/^[a-z]:/i, ''));
const clean = value => !value.split(/[\\/]/).some(part => part && sensitive.test(part));

function directory(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || !windows(value) || !clean(value)) throw Error();
  const real = fs.realpathSync(value);
  if (path.resolve(value) !== real || !clean(real) || !fs.statSync(real).isDirectory()) throw Error();
  return real;
}

function readPath(event, cwd, roots) {
  if (event.hook_event_name !== 'PreToolUse' || event.tool_name !== 'Read' || path.resolve(event.cwd) !== cwd) throw Error();
  const file = event.tool_input?.file_path;
  if (typeof file !== 'string' || !windows(path.resolve(cwd, file)) || !clean(file)) throw Error();
  const candidate = path.resolve(cwd, file);
  if (!clean(candidate) || fs.realpathSync(candidate) !== candidate) throw Error();
  if (!roots.some(root => {
    const rel = path.relative(root, candidate);
    return rel && !path.isAbsolute(rel) && !rel.startsWith('..');
  })) throw Error();
  const stat = fs.lstatSync(candidate);
  if (!stat.isFile() || stat.nlink !== 1 || /^[a-z]:[\\/]?$/i.test(file)) throw Error();
  return candidate;
}

module.exports = { directory, readPath };
