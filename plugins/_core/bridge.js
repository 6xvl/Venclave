const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { engines, starters } = require('./Claude/App/engines');

const BODY = 512 * 1024;

function bridge(handle) {
  const token = randomBytes(32).toString('hex');
  const files = new Set();
  let stopped = false;
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
    try {
      const parts = [];
      let size = 0;
      for await (const part of req) if ((size += part.length) <= BODY) parts.push(part);
      if (size > BODY) return void res.writeHead(413).end();
      await handle(new URL(req.url, 'http://127.0.0.1'), res, Buffer.concat(parts).toString());
    }
    catch { res.writeHead(503).end(); }
  });
  return {
    async listen() {
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
      if (stopped) server.close();
    },
    publish(folder) {
      const target = path.join(folder, 'bridge.json');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(target + '.new', JSON.stringify({ port: server.address().port, token }), { mode: 0o600 });
      fs.renameSync(target + '.new', target);
      files.add(target);
    },
    stop() {
      stopped = true;
      // Another one may have taken this place meanwhile: its address stays.
      for (const file of files) try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }); } catch {}
      server.close();
      server.closeAllConnections();
    },
  };
}

function attach(electron, modules, folder) {
  return engines(starters(electron, modules), () => null, null, folder);
}

module.exports = { bridge, attach };
