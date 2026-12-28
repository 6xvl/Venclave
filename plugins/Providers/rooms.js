// From which size on Claude sums up a chat, for each of its models, by Claude Code's own word. The app starts an engine for
// a moment that counts on this PC, without a request to anyone. One at a time, and never one that has to ask the network.
const os = require('os');

// `tell(model, room)` hears each number. `kept` lives over a new start of the plugin, so that one waits for the last engine.
// The app can't be told to give one up. After one that hangs the others wait until it is closed, or for `again`, and then for a menu.
function claudeRooms(app, tell, kept, late = 10000, again = 600000) {
  const known = new Map(), failed = new Map();
  let queue = [], now = null, off = false, cancel = () => {};

  async function ask(model) {
    let over = false, timer, pause;
    // The app ends its engine when our function is done, and tries once more when that throws. So this always just returns.
    const end = new Promise(done => { cancel = () => { over = true; done(null); }; timer = setTimeout(cancel, late); });
    const count = async (q, how) => { try { return how?.countsLocally && !over ? await Promise.race([q.getContextUsage({ detail: 'summary' }), end]) : null; } catch { return null; } };
    const answer = (async () => app.withTemporaryQuery(os.homedir(), count, undefined, undefined, { withoutFolderSettings: true, model }))();
    const closed = answer.then(() => {}, () => {}).then(() => { clearTimeout(pause); pause = null; return 'closed'; });
    kept.asking = Promise.race([closed, end.then(() => new Promise(done => { if (pause !== null) pause = setTimeout(done, again, 'hangs').unref(); }))]);
    try {
      const use = await Promise.race([answer, end]);
      return [use?.autoCompactThreshold, use?.rawMaxTokens].find(n => n > 0) || null;
    } catch { return null; } finally { clearTimeout(timer); }
  }

  async function work() {
    if (now) return;
    now = true;
    while (queue.length) {
      const last = await kept.asking;
      if (off) return;
      kept.asking = null;
      if (last === 'hangs') { queue = []; break; }
      const model = now = queue.shift(), room = await ask(model);
      if (off) return;
      if (room) { known.set(model, room); tell(model, room); } else failed.set(model, Date.now());
    }
    now = null;
  }

  return {
    // The newest wish goes first.
    want(models) {
      models.filter(m => known.has(m)).forEach(m => tell(m, known.get(m)));
      const open = models.filter(m => !known.has(m) && m !== now && !(Date.now() - failed.get(m) < again));
      queue = [...new Set([...open, ...queue])];
      work();
    },
    stop() { off = true; queue = []; cancel(); },
  };
}
module.exports = { claudeRooms };
