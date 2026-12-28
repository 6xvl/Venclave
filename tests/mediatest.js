// The pictures of old chats and of the Library: node tests/mediatest.js
const assert = require('assert'), fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { serve } = require('../plugins/PagePatches/media');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mediatest-')), images = path.join(home, 'bridge_images'), logs = [];
const picture = Buffer.from([137, 80, 78, 71, 1, 2, 3]), video = Buffer.alloc(3_000_000, 7);
fs.mkdirSync(images);
fs.writeFileSync(path.join(images, 'a.png'), picture); fs.writeFileSync(path.join(home, 'Ünï clip.mp4'), video); fs.writeFileSync(path.join(home, 'secret.txt'), 'no');
fs.writeFileSync(path.join(home, 'bridge_media.json'), JSON.stringify({ c1: path.join(home, 'Ünï clip.mp4'), d1: path.join(home, 'secret.txt'), e1: path.join(home, 'gone.png') }));
fs.writeFileSync(path.join(home, 'bridge_gallery.json'), JSON.stringify([{ id: 'a1', file: 'a.png', ts: 5 }, { id: 'b1', file: 'gone.png', ts: 4 }, { id: 'f1', file: '..\\secret.txt' }]));

const one = serve(home, t => logs.push(t), 0);
const get = (url, headers = {}, method = 'GET') => new Promise((done, fail) => {
  const { port } = one.server.address();
  http.request({ host: '127.0.0.1', port, path: url, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => { const parts = []; res.on('data', p => parts.push(p)); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) })); }).on('error', fail).end();
});
const PAGE = { origin: 'https://claude.ai' };

one.server.once('listening', async () => {
  try {
    const list = await get('/gallery', PAGE), found = JSON.parse(list.body).images;
    assert.equal(found.length, 1, 'only pictures that are still there'); assert.equal(found[0].ts, 5);
    const shown = await get(new URL(found[0].url).pathname, PAGE);
    assert(shown.body.equals(picture)); assert.equal(shown.headers['content-type'], 'image/png'); assert.equal(shown.headers['access-control-allow-origin'], PAGE.origin);
    const clip = await get('/media/c1?slot=g0&final=1', PAGE);
    assert(clip.body.equals(video)); assert.equal(clip.headers['content-length'], String(video.length));
    assert.equal((await get('/media/a1')).status, 200, 'an <img> sends no origin');
    for (const url of ['/media/d1', '/media/e1', '/media/f1', '/media/zz', '/media/', '/', '/media/../bridge_media.json', '/v1/messages']) assert.equal((await get(url, PAGE)).status, 404, url);
    for (const headers of [{ origin: 'https://evil.example' }, { host: 'evil.example' }, { origin: 'null' }]) { assert.equal((await get('/gallery', headers)).status, 403); assert.equal((await get('/media/a1', headers)).status, 403); }
    assert.equal((await get('/gallery', { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await get('/media/a1', PAGE, 'DELETE')).status, 404);

    fs.writeFileSync(path.join(home, 'bridge_gallery.json'), 'broken'); assert.deepEqual(JSON.parse((await get('/gallery', PAGE)).body).images, []);
    assert.equal((await get('/media/c1', PAGE)).status, 200, 'a broken list takes only its own pictures along');

    for (const odd of ['{}', '"x"', 'null', '7', '[null, 5, {"id": 1, "file": 2}, {"id": "a1", "file": ["a.png"]}]']) {
      fs.writeFileSync(path.join(home, 'bridge_gallery.json'), odd); assert.deepEqual(JSON.parse((await get('/gallery', PAGE)).body).images, [], odd);
    }
    for (const odd of ['[]', '"x"', 'null', '{"c1": 7, "a1": {}}']) { fs.writeFileSync(path.join(home, 'bridge_media.json'), odd); assert.equal((await get('/media/c1', PAGE)).status, 404, odd); }

    // Requests that are broken off leave no file open.
    fs.writeFileSync(path.join(home, 'bridge_media.json'), JSON.stringify({ c1: path.join(home, 'Ünï clip.mp4') }));
    let open = 0; const was = { open: fs.open, close: fs.close };
    fs.open = (file, how, then) => was.open(file, how, (e, fd) => { if (!e) open++; setTimeout(() => then(e, fd), 5); });
    fs.close = (fd, then) => was.close(fd, e => { open--; if (then) then(e); });
    for (let i = 0; i < 40; i++) await new Promise(r => { const q = http.get({ host: '127.0.0.1', port: one.server.address().port, path: '/media/c1' }, a => { a.on('error', () => {}); q.destroy(); }); q.on('error', () => {}); q.on('close', r); if (i % 2) setTimeout(() => q.destroy(), 2); });
    await new Promise(r => setTimeout(r, 300)); Object.assign(fs, was); assert.equal(open, 0, open + ' files left open');

    // The port is taken: it says so, and the rest of the plugin goes on. A new start right after a stop gets it back.
    const { port } = one.server.address(), second = serve(home, t => logs.push(t), port);
    await new Promise(r => second.server.once('error', r)); assert.equal(logs.length, 1);
    one.close(); const third = serve(home, t => logs.push(t), port);
    await new Promise((r, x) => { third.server.once('listening', r); third.server.once('error', x); }); third.close();
    console.log('media ok');
  } finally { one.close(); fs.rmSync(home, { recursive: true, force: true }); }
});
