'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { price } = require('./prices');

async function scan(file, offset, accept) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size <= offset) return offset;
    let start = offset, parts = [], length = 0;
    for await (const chunk of handle.createReadStream({ start: offset, end: size - 1, autoClose: false })) {
      for (let i = 0; i < chunk.length;) {
        const nl = chunk.indexOf(10, i), end = nl < 0 ? chunk.length : nl;
        length += end - i;
        if (length <= 64 * 1024 * 1024) parts.push(chunk.subarray(i, end));
        if (nl < 0) break;
        if (length <= 64 * 1024 * 1024) {
          let row;
          try { row = JSON.parse(Buffer.concat(parts).toString()); } catch {}
          if (row) accept(row);
        }
        offset = start + nl + 1;
        parts = []; length = 0; i = nl + 1;
      }
      start += chunk.length;
    }
    return offset;
  } finally { await handle.close(); }
}

const turn = () => ({ messages: new Map() });
const toolResult = b => b?.type === 'tool_result';
function record(row, target) {
  const m = row.message;
  if (row.type === 'assistant' && typeof m?.id === 'string' && typeof m.model === 'string' && m.usage &&
      !/^msg_ven_(ollama|local)_/.test(m.id) && m.model !== '<synthetic>') target.messages.set(m.id, { ...price(m), at: Date.parse(row.timestamp) || 0 });
}

function summarize(answer, agents, turns) {
  const totals = { providers: {}, dollars: 0, known: false, unknown: 0, input: 0, read: 0, write: 0, output: 0, search: 0, agents: 0 };
  function add(entries, agent) {
    for (const cost of entries.values()) {
      if (cost.dollars === null) totals.unknown += cost.tokens;
      else {
        totals.known = true;
        totals.dollars += cost.dollars;
        totals.providers[cost.provider] = (totals.providers[cost.provider] || 0) + cost.dollars;
        if (agent) totals.agents += cost.dollars;
        else for (const key of ['input', 'read', 'write', 'output', 'search']) totals[key] += cost[key];
      }
    }
  }
  add(answer.messages, false);
  for (const [id, agent] of agents) {
    // Forks repeat the parent's messages. A resumed agent's later messages belong to the answer that resumed it.
    const links = agent.links;
    if (links) add(new Map([...agent.messages].filter(([message, cost]) => !turns.has(message) &&
      (links.findLast(link => link.at <= cost.at) || links[0]).answer === answer)), true);
  }
  return totals.known || totals.unknown ? totals : null;
}

function counter(file) {
  let offset = 0, current = turn();
  const turns = new Map(), agents = new Map(), tools = new Map(), links = new Map(), parents = new Map(), runs = new Map();
  const link = (id, call) => links.set(id, [...(links.get(id) || []), call].sort((a, b) => a.at - b.at));
  const folder = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
  return async keys => {
    if ((await fs.promises.stat(file)).size < offset) {
      offset = 0; current = turn(); turns.clear(); agents.clear(); tools.clear(); links.clear(); parents.clear(); runs.clear();
    }
    offset = await scan(file, offset, row => {
      const blocks = Array.isArray(row.message?.content) ? row.message.content : [];
      // The app shows what follows the word of a background task as part of the same answer.
      if (row.type === 'user' && !row.isMeta && !row.isSidechain && !row.isCompactSummary && row.origin?.kind !== 'task-notification' && !blocks.some(toolResult)) current = turn();
      if (row.type === 'assistant' && typeof row.message?.id === 'string') {
        const answer = turns.get(row.message.id) || current;
        turns.set(row.message.id, answer);
        record(row, answer);
        for (const b of blocks) if (b.type === 'tool_use' && ['Agent', 'Task', 'SendMessage', 'Workflow'].includes(b.name)) tools.set(b.id, { answer, at: Date.parse(row.timestamp) || 0, to: b.input?.to });
      }
      for (const b of blocks.filter(toolResult)) {
        const call = tools.get(b.tool_use_id);
        if (!call) continue;
        const text = Array.isArray(b.content) ? b.content.map(part => part.text || '').join('\n') : b.content;
        const result = row.toolUseResult;
        if (typeof result?.runId === 'string') runs.set(result.runId, call);
        const id = result?.agentId || result?.resumedAgentId || (result?.success && call.to) || /\bagentId:\s*([\w-]+)/i.exec(text || '')?.[1];
        if (typeof id === 'string' && /^[\w-]+$/.test(id)) link(id, call);
      }
    });
    const list = async dir => {
      try { return await fs.promises.readdir(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; return []; }
    };
    const found = [];
    for (const [dir, run] of [[folder], ...[...runs].filter(([id]) => /^[\w-]+$/.test(id)).map(([id, call]) => [path.join(folder, 'workflows', id), call])]) {
      for (const name of await list(dir)) {
        const id = /^agent-([\w-]+)\.jsonl$/.exec(name)?.[1];
        if (!id) continue;
        const agent = agents.get(id) || { offset: 0, messages: new Map() };
        agent.offset = await scan(path.join(dir, name), agent.offset, row => record(row, agent));
        agents.set(id, agent);
        if (run) { agent.links = [run]; continue; }
        if (!parents.has(id)) {
          try { parents.set(id, JSON.parse(await fs.promises.readFile(path.join(dir, `agent-${id}.meta.json`), 'utf8')).parentAgentId || null); } catch {}
        }
        found.push(id);
      }
    }
    for (const id of found) {
      let top = id;
      for (let i = 0; i < 10 && parents.get(top); i++) top = parents.get(top);
      agents.get(id).links = links.get(top);
    }
    return Object.fromEntries(keys.map(key => [key, turns.has(key) ? summarize(turns.get(key), agents, turns) : null]));
  };
}

if (parentPort) {
  const sessions = new Map();
  let queue = Promise.resolve();
  parentPort.on('message', request => { queue = queue.then(() => read(request)); });
  async function read({ ticket, id, keys }) {
    let result = null;
    try {
      if (/^[a-f0-9-]{36}$/i.test(id)) {
        if (!sessions.has(id)) {
          for (const dir of await fs.promises.readdir(workerData, { withFileTypes: true })) {
            if (!dir.isDirectory()) continue;
            const file = path.join(workerData, dir.name, `${id}.jsonl`);
            try { if ((await fs.promises.stat(file)).isFile()) { sessions.set(id, counter(file)); break; } }
            catch (e) { if (e.code !== 'ENOENT') throw e; }
          }
        }
        if (sessions.size > 4) sessions.delete(sessions.keys().next().value);
        const count = sessions.get(id);
        if (count) { sessions.delete(id); sessions.set(id, count); result = await count(keys); }   // the last used is the last to go
      }
    } catch {}
    parentPort.postMessage({ ticket, result });
  }
}
module.exports = { counter };
