// The pictures and videos that chats point to, and those of the Library, for Claude's page. The addresses are those of a program
// that is gone, since old chats have them in their text. Only reads, and only files that are on one of the two lists.
const fs = require('fs'), path = require('path'), http = require('http');

const PAGE = 'https://claude.ai', PORT = 8113;
const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

// What isn't of the shape of `empty` counts as nothing.
const read = (file, empty) => { try { const all = JSON.parse(fs.readFileSync(file, 'utf8')); return all && typeof all === 'object' && Array.isArray(all) === Array.isArray(empty) ? all : empty; } catch (e) { return empty; } };

function lists(home) {
  const shown = new Map(Object.entries(read(path.join(home, 'bridge_media.json'), {})).filter(([, file]) => typeof file === 'string'));
  const made = read(path.join(home, 'bridge_gallery.json'), []).filter(p => p && typeof p.id === 'string' && typeof p.file === 'string').map(p => ({ id: p.id, ts: p.ts || 0, file: path.join(home, 'bridge_images', path.basename(p.file)) })).filter(p => fs.existsSync(p.file));
  made.forEach(p => shown.set(p.id, p.file));
  return { shown, made };
}

// A page of another site can't read an answer, but it could show a picture whose id it knows. The list would tell it the ids.
function allowed({ headers }, port, listing) {
  const { origin, host } = headers, site = headers['sec-fetch-site'] || 'none';
  return host === `127.0.0.1:${port}` && (origin ? origin === PAGE : !listing || site === 'none');
}

function serve(home, log, port = PORT) {
  const server = http.createServer((req, res) => {
    const at = server.address().port, [, kind, id] = /^\/(gallery|media)(?:\/([0-9a-f]+))?(?:\?.*)?$/.exec(req.url) || [];
    const end = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': PAGE }); res.end(JSON.stringify(value)); };
    if (req.method !== 'GET' || !kind) return end(404, { error: 'Not here.' });
    if (!allowed(req, at, kind === 'gallery')) return end(403, { error: 'Only for the Claude app.' });
    const { shown, made } = lists(home);
    if (kind === 'gallery') return end(200, { images: made.map(({ id, ts }) => ({ url: `http://127.0.0.1:${at}/media/${id}`, ts })) });
    const file = shown.get(id), type = file && TYPES[path.extname(file).toLowerCase()];
    if (!type) return end(404, { error: 'No such picture.' });
    fs.open(file, 'r', (error, fd) => {
      if (error) return end(404, { error: 'The file is gone.' });
      const { size } = fs.fstatSync(fd);
      if (res.destroyed || !size) { fs.close(fd, () => {}); return end(404, { error: 'The file is empty.' }); }
      res.writeHead(200, { 'content-type': type, 'content-length': size, 'access-control-allow-origin': PAGE, 'access-control-expose-headers': 'Content-Length', 'cache-control': 'no-store' });
      const bytes = fs.createReadStream(null, { fd, end: size - 1 }).on('error', () => res.destroy());
      res.on('close', () => bytes.destroy());
      bytes.pipe(res);
    });
  });
  server.on('error', e => log('no pictures in old chats and in the Library: ' + e.message));
  server.listen(port, '127.0.0.1');
  return { server, close: () => { server.close(); server.closeAllConnections(); } };
}

module.exports = { serve };
