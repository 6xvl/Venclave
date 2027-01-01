// Files from the phone that didn't arrive in a chat on a further account. Claude Code says which ones; the app's own connection
// to claude.ai fetches them, so no login comes by here. They go where Claude Code puts such files.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { createHash } = require('node:crypto');

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, MOST = 100 * 1024 * 1024, KEEP = 120000;
const further = chat => /^claude-\d+:/.test(chat?.model ?? '');

// Claude Code's report on one message: { of, total, ids }. `ids` are those that could not be downloaded; one that is deleted or
// too large stays away. The message itself also names files that did arrive, so it is not used.
function missing(message) {
  if (message?.type !== 'system' || message.subtype !== 'file_attachments_missing') return null;
  const list = Object.values(message).find(v => Array.isArray(v) && v.some(f => f?.file_uuid));
  return list ? { of: message.message_uuid, total: list.length, ids: list.filter(f => ID.test(f?.file_uuid) && Object.values(f).includes('download')).map(f => f.file_uuid.toLowerCase()) } : null;
}

// The name comes with the file. Read knows a picture by its ending.
const KINDS = [['png', /^\x89PNG/], ['jpg', /^\xff\xd8\xff/], ['gif', /^GIF8/], ['webp', /^RIFF[^]{4}WEBP/], ['pdf', /^%PDF-/]];
const ending = bytes => KINDS.find(([, start]) => start.test(bytes.toString('latin1', 0, 12)))?.[0];

// A name that is one plain file on Windows too.
function safe(id, name, bytes) {
  const kind = bytes && !/\.\w{1,8}$/.test(name) && ending(bytes);
  if (kind) name = (name || 'file') + '.' + kind;
  const plain = name.replace(/^.*[\\/]/, '').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_').slice(-120).replace(/[. ]+$/, '_') || 'file';
  return createHash('sha256').update(id).digest('hex').slice(0, 8) + '-' + plain;
}

const nameIn = header => { try { return decodeURIComponent(/filename\*=utf-8''([^;]+)/i.exec(header ?? '')[1]); } catch { return ''; } };

// `allowed(org)` is false when the app may not fetch files.
function inbox({ ctx, fetch, allowed, root = path.join(os.homedir(), '.claude', 'uploads'), now = Date.now, wait = 5000 }) {
  const chats = new Map(), wakes = new Set();   // the engine's chat -> { reports, owed, through }: owed are the messages that went on without theirs
  const of = own => { if (!chats.has(own)) chats.set(own, { reports: [], owed: [], through: new Set() }); const it = chats.get(own), fresh = x => now() - x.at < KEEP; it.reports = it.reports.filter(fresh); it.owed = it.owed.filter(fresh); return it; };
  return {
    hear(app, e) {
      const report = missing(e?.message), chat = report && app.sessions.get(e.sessionId), own = chat?.cliSessionId;
      if (!own || !further(chat)) return;
      const it = of(own);
      if (it.through.has(report.of)) return;   // said again
      const at = it.reports.findIndex(r => r.of && r.of === report.of);
      if (at >= 0) it.reports[at] = { ...report, at: now() };   // it states the whole list again
      else if (it.owed.length) { it.owed.shift(); if (report.of) it.through.add(report.of); }
      else it.reports.push({ ...report, at: now() });
      for (const wake of wakes) wake();
    },
    // The files of this chat's next message with a notice, `count` of them by its text: [path]. Each such message takes one
    // report, also when it wants none of the files (count 0), so that no file gets to another message.
    async take(app, own, count, signal) {
      const chat = [...(app?.sessions?.values() ?? [])].find(c => c.cliSessionId === own), org = require('../Claude/App/account').account(app, ctx)?.orgId;
      if (!further(chat) || !org || !ID.test(own)) throw Error('not a chat on a further account');
      if (!of(own).reports.length) await new Promise(done => {
        const end = () => { clearTimeout(timer); wakes.delete(look); done(); }, look = () => { if (of(own).reports.length) end(); }, timer = setTimeout(end, wait);
        wakes.add(look);
      });
      const report = of(own).reports.shift();
      if (!report) { of(own).owed.push({ at: now() }); throw Error('Claude Code did not say which file'); }
      if (report.of) of(own).through.add(report.of);
      if (!count) return [];
      if (report.total !== count) throw Error('the report is about another message');
      if (!await allowed(org)) throw Error('the app may not fetch files');
      const folder = path.join(root, own);
      await fs.promises.mkdir(folder, { recursive: true });
      const got = await Promise.all(report.ids.map(async id => {
        try {
          const reply = await fetch(`https://claude.ai/api/organizations/${encodeURIComponent(org)}/files/${id}/contents`, { signal, redirect: 'error' });
          if (!reply.ok || /^text\/html/i.test(reply.headers.get('content-type') ?? '') && !reply.headers.has('x-served-file-size') || Number(reply.headers.get('content-length')) > MOST) return null;
          const bytes = Buffer.from(await reply.arrayBuffer()), file = path.join(folder, safe(id, nameIn(reply.headers.get('content-disposition')), bytes));
          if (!bytes.length || bytes.length > MOST) return null;
          await fs.promises.writeFile(file, bytes);
          return file;
        } catch { return null; }
      }));
      return got.filter(Boolean);
    },
  };
}
module.exports = { inbox, missing, safe };
