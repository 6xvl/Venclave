// A door for the command line into the running Claude: `node cli.js` asks, this answers. Only the commands in
// `commands.js`, all of them read-only. It listens on a pipe of this PC, and a caller must know the key, which is new with
// every start and lies in the user's own folder.
const { definePlugin } = require('../_api');
const net = require('net'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const commands = require('./commands');

let active = null;
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = definePlugin({
  name: 'Door',
  description: 'Lets the command line ask the running Claude where its memory goes and what changes on its page. No chat texts.',
  defaultEnabled: true,
  start(ctx) {
    const key = crypto.randomBytes(24).toString('hex'), pipe = '\\\\.\\pipe\\venclave-door-' + crypto.randomBytes(8).toString('hex');
    const file = path.join(ctx.userDir, 'data', 'Door.key.json'), open = new Set();
    const server = net.createServer(socket => {
      open.add(socket);
      let text = '';
      const left = new AbortController();   // the caller hung up, or the plugin goes off
      socket.setEncoding('utf8');
      socket.setTimeout(60000, () => socket.destroy());
      socket.on('error', () => {});
      socket.on('close', () => { open.delete(socket); left.abort(); });
      socket.on('data', async part => {
        if (text === null) return;
        text += part;
        if (text.length > 4096) return socket.destroy();
        if (!text.includes('\n')) return;
        let asked, answer;
        try { asked = JSON.parse(text); } catch (e) { asked = null; }
        text = null;
        if (!asked || typeof asked.key !== 'string' || !same(asked.key, key)) return socket.destroy();
        try {
          if (!Object.prototype.hasOwnProperty.call(commands, asked.command)) throw new Error('commands: ' + Object.keys(commands).join(', '));
          answer = { ok: await commands[asked.command](ctx.electron, asked.with, left.signal) };
        } catch (e) { answer = { error: String(e && e.message || e) }; }
        if (!socket.destroyed) socket.end(JSON.stringify(answer) + '\n');
      });
    });
    server.on('error', e => ctx.log('the door is closed: ' + e.message));
    server.listen(pipe, () => {
      if (active !== me) return;
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ pipe, key })); }
      catch (e) { ctx.log('the key could not be saved: ' + e.message); }
    });
    const me = active = { close() {
      server.close();
      for (const s of open) s.destroy();
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).key === key) fs.unlinkSync(file); } catch (e) { /* never written */ }
    } };
  },
  stop() { if (active) active.close(); active = null; },
});
