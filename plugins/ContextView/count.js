// Turns Claude Code's count of a chat into a few rows in plain words. Every token is in exactly one row.
var TOOLS = { Bash: 'Commands', PowerShell: 'Commands', Read: 'Files read', Edit: 'Files edited', Write: 'Files written', Grep: 'Searches in files', Glob: 'Searches in files', Agent: 'Helper agents', SendMessage: 'Helper agents', WebSearch: 'Web', WebFetch: 'Web', ToolSearch: 'Looking up tools', Skill: 'Skills' };
var EXTRAS = [[/^hook_/, 'Your hooks'], [/tool/, 'Lists of tools'], [/^mcp_/, 'Instructions of connectors'], [/skill/, 'Skills'], [/agent/, 'List of agents'], [/instructions|memory/, 'Rules and memory'], [/file/, 'Files']];
var ALWAYS = { system_prompt: "Claude's own instructions", system_tools: 'Built-in tools', mcp_tools: 'Tools of connectors', mcp_instructions: 'Instructions of connectors', custom_agents: 'Your agents', memory_files: 'Rules and memory', skills: 'Your skills' };
var ROOM = { free_space: 1, autocompact_buffer: 1, compact_buffer: 1 };

// Claude Code's copy of its instructions and tools in the chat file. Those are counted already.
var COPY = 'prompt_snapshot';

function num(x) { return typeof x === 'number' && x > 0 ? x : 0; }

// The biggest four, and the rest as one, so that they add up to the row.
function parts(all, whole) {
  var by = {};
  all.forEach(function (p) { if (num(p[1])) by[p[0]] = (by[p[0]] || 0) + p[1]; });
  var list = Object.keys(by).map(function (name) { return { name: name, tokens: by[name] }; }).sort(function (a, b) { return b.tokens - a.tokens; }).slice(0, 4);
  var rest = whole - list.reduce(function (n, p) { return n + p.tokens; }, 0);
  if (rest > 0) list.push({ name: 'Other', tokens: rest });
  return rest < 0 ? [] : list;
}

function toolName(name) {
  var mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!mcp) return TOOLS[name] || name;
  var server = mcp[1].replace(/^plugin_/, '').replace(/_/g, ' ');
  return /^[0-9a-f-]{36}$/.test(mcp[1]) ? mcp[2].replace(/_/g, ' ') : server;
}

// null: not a count that can be trusted, so Claude's own list stays.
function rowsOf(usage) {
  var m = usage && usage.messageBreakdown, total = usage && num(usage.totalTokens), max = usage && num(usage.rawMaxTokens);
  if (!m || !total || !max || !Array.isArray(usage.categories)) return null;
  var always = [], alwaysAll = 0, messages = 0, unknown = 0;
  usage.categories.forEach(function (c) {
    if (c.isDeferred || /_deferred$/.test(c.id || '') || ROOM[c.id]) return;
    if (c.id === 'messages') messages += num(c.tokens);
    else if (ALWAYS[c.id]) { alwaysAll += num(c.tokens); always.push([ALWAYS[c.id], c.tokens]); } else unknown += num(c.tokens);
  });
  var work = num(m.toolCallTokens) + num(m.toolResultTokens), talk = num(m.userMessageTokens) + num(m.assistantMessageTokens), attached = (m.attachmentsByType || []).filter(function (a) { return a.name !== COPY; });
  var extra = num(num(m.attachmentTokens) - (m.attachmentsByType || []).reduce(function (n, a) { return n + (a.name === COPY ? num(a.tokens) : 0); }, 0));
  var known = work + talk + extra + alwaysAll;
  if (known > total * 1.02) return null;
  var rows = [
    { id: 'work', name: "Claude's work", hint: 'Commands it ran, files it read, and what came back', tokens: work, parts: parts((m.toolCallsByType || []).map(function (t) { return [toolName(t.name), num(t.callTokens) + num(t.resultTokens)]; }), work) },
    { id: 'talk', name: 'The conversation', hint: 'What you and Claude wrote', tokens: talk, parts: parts([[usage.lastCompactedAt ? 'You, and the summary of earlier' : 'You', m.userMessageTokens], ['Claude', m.assistantMessageTokens]], talk) },
    { id: 'extra', name: 'Added automatically', hint: 'Notes that hooks and Claude Code put in along the way', tokens: extra, parts: parts(attached.map(function (a) { var e = EXTRAS.find(function (x) { return x[0].test(a.name); }); return [e ? e[1] : 'Other', a.tokens]; }).filter(function (p) { return p[0] !== 'Other'; }), extra) },
    { id: 'always', name: 'In every chat', hint: 'Loaded before you write anything', tokens: alwaysAll, parts: parts(always, alwaysAll) },
  ].filter(function (r) { return r.tokens; }).sort(function (a, b) { return b.tokens - a.tokens; });
  if (total > known) rows.push({ id: 'unknown', name: 'Not identified', hint: 'Claude Code counts it but does not say what it is', tokens: total - known, parts: [] });
  var auto = usage.isAutoCompactEnabled !== false && num(usage.autoCompactThreshold) && usage.autoCompactThreshold <= max;
  return { rows: rows, total: total, limit: auto ? usage.autoCompactThreshold : max, compacts: !!auto };
}

function short(n) { return n >= 999500 ? (n / 1e6).toFixed(1) + 'M' : n >= 9950 ? Math.round(n / 1000) + 'K' : n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(Math.round(n)); }

if (typeof module !== 'undefined') module.exports = { rowsOf: rowsOf, short: short };
