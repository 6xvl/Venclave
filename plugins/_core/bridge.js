const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { engines, starters } = require('./engines');

function bridge(handle) {
  const token = randomBytes(32).toString('hex');
  let file, stopped = false;
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
    try { await handle(new URL(req.url, 'http://127.0.0.1'), res); }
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
      file = target;
    },
    stop() {
      stopped = true;
      // Another one may have taken this place meanwhile: its address stays.
      try { if (file && JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }); } catch {}
      server.close();
      server.closeAllConnections();
    },
  };
}

function attach(electron, modules, folder) {
  return engines(starters(electron, modules), () => null, null, folder);
}

module.exports = { bridge, attach };
