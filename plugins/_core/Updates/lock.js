// One updater at a time on this PC, also with several Claudes. The lock is a named pipe: Windows takes it back from a process
// that ends, however it ends.
const net = require('net');
const fs = require('fs');
const { createHash } = require('crypto');

function listen(name) {
  const server = net.createServer(caller => caller.destroy());
  return new Promise((done, no) => {
    server.once('error', e => e.code === 'EADDRINUSE' || e.code === 'EACCES' ? done(null) : no(e));
    server.listen(name, () => { server.unref(); done(() => new Promise(r => server.close(r))); });
  });
}

// Returns what gives it back.
module.exports = async function take(root, signal, patience) {
  const name = '\\\\.\\pipe\\venclave-updates-' + createHash('sha1').update(fs.realpathSync.native(root).toLowerCase()).digest('hex').slice(0, 20);
  for (const end = Date.now() + patience; ;) {
    signal.throwIfAborted();
    const free = await listen(name);
    if (free) return free;
    if (Date.now() >= end) throw new Error('Another Claude is busy with an update.');
    await new Promise(r => setTimeout(r, 200));
  }
};
