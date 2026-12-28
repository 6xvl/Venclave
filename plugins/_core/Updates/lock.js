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

const pipe = root => '\\\\.\\pipe\\venclave-updates-' + createHash('sha1').update(fs.realpathSync.native(root).toLowerCase()).digest('hex').slice(0, 20);

// Returns what gives it back.
async function take(root, signal, patience) {
  const name = pipe(root);
  for (const end = Date.now() + patience; ;) {
    signal.throwIfAborted();
    const free = await listen(name);
    if (free) return free;
    if (Date.now() >= end) throw new Error('Another Claude is busy with an update.');
    await new Promise(r => setTimeout(r, 200));
  }
}

// Every Claude with this Venclave holds one of a few places while it runs, so that each can tell whether it is the only one.
const PLACES = 8;
async function attend(root) {
  const name = i => pipe(root) + '-' + i;
  let mine = 0, leave = null;
  while (mine < PLACES && !(leave = await listen(name(mine)))) mine++;
  return {
    leave: async () => { if (leave) await leave(); },
    async alone() {
      if (!leave) return false;
      for (let i = 0; i < PLACES; i++) {
        if (i === mine) continue;
        const free = await listen(name(i));
        if (!free) return false;
        await free();
      }
      return true;
    },
  };
}

module.exports = Object.assign(take, { attend });
