'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const SWITCHES = {
  traffic: ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'],
  telemetry: ['DISABLE_TELEMETRY', 'DO_NOT_TRACK'],
  errors: ['DISABLE_ERROR_REPORTING'],
  survey: ['CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY'],
  feedback: ['DISABLE_FEEDBACK_COMMAND'],
};

function settingsFile() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function read(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  let data;
  try {
    data = text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {};
  } catch {
    throw new Error('Claude settings.json is not valid JSON; left unchanged');
  }
  if (!isObject(data) || (data.env !== undefined && !isObject(data.env))) {
    throw new Error('Claude settings.json has an unexpected format; left unchanged');
  }
  return { text, data };
}

function write(file, current) {
  const indent = /^([ \t]+)"/m.exec(current.text)?.[1] ?? '  ';
  let next = JSON.stringify(current.data, null, indent) + (!current.text || current.text.endsWith('\n') ? '\n' : '');
  if (current.text.includes('\r\n')) next = next.replaceAll('\n', '\r\n');
  if (current.text.startsWith('\uFEFF')) next = '\uFEFF' + next;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const target = current.text ? fs.realpathSync(file) : file;
  const temp = `${target}.${process.pid}.venclave.tmp`;
  try {
    fs.writeFileSync(temp, next, { mode: current.text ? fs.statSync(target).mode & 0o777 : 0o600 });
    fs.renameSync(temp, target);
  } catch (e) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    throw e;
  }
}

// Adds only keys that do not exist. Existing values, including empty or false ones, are never changed.
function applyMissing(file) {
  const current = read(file);
  const env = { ...(current.data.env || {}) };
  const added = [];
  for (const variables of Object.values(SWITCHES)) {
    if (variables.some((variable) => Object.prototype.hasOwnProperty.call(env, variable))) continue;
    for (const variable of variables) {
      env[variable] = '1';
      added.push(variable);
    }
  }
  if (added.length !== 0) {
    current.data.env = env;
    write(file, current);
  }
  return added;
}

// Removes only the keys this run added, and only if they still hold the value it wrote.
function removeAdded(file, added) {
  if (!added || added.length === 0) return [];
  const current = read(file);
  const env = { ...(current.data.env || {}) };
  const removed = [];
  for (const variable of added) {
    if (env[variable] === '1') {
      delete env[variable];
      removed.push(variable);
    }
  }
  if (removed.length !== 0) {
    if (Object.keys(env).length > 0) current.data.env = env;
    else delete current.data.env;
    write(file, current);
  }
  return removed;
}

module.exports = { SWITCHES, settingsFile, read, applyMissing, removeAdded };
