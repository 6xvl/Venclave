// Tells which points find.js misses in a page: in the log, and those with `tell` to the person, in one notice for all of them.
const path = require('path');
const told = new Set(), resting = new Map();

function tell(ctx, { point, without, page, tell: notice }) {
  if (told.has(page + point)) return;   // a plugin that starts again looks again, in the same page
  told.add(page + point);
  const version = 'Claude ' + (ctx.electron?.app?.getVersion?.() || '(version unknown)');
  ctx.log(`${version}: "${point}" is missing in the ${page === 'app' ? 'app' : 'page'}. Without it: ${without}`);
  const host = globalThis.__claudePlugins;
  if (!notice || resting.has(point) || !host?.entries?.get('Notices')?.started) return;   // the host may have refused its files
  resting.set(point, without);
  require(path.join(host.dir, '_core', 'Notices', 'queue.js')).show({
    type: 'problem', title: 'Venclave does not find its place in Claude',
    text: `${version} looks different: ${[...resting.keys()].join(', ')} not found. Until an update of Venclave these rest: ${[...new Set(resting.values())].join('; ')}. Everything else works.`.slice(0, 400),
  }, { slot: 'claude' });
}

const owner = ctx => JSON.stringify(path.basename(ctx.pluginDir ?? ''));   // not the whole path: Claude's page has no business with it
// A plugin's script for the page, so that what it watches is known as this plugin's.
const owned = (ctx, script) => `window.__VenclaveOwner=${owner(ctx)};${script}`;

// `run(code)` runs code in the page. It ends with the page, or when the plugin looks for no points there any more.
async function listen(ctx, run) {
  try { for (let it; (it = await run(`window.__VenclaveClaude && window.__VenclaveClaude.next(${owner(ctx)})`));) tell(ctx, it); }
  catch (e) { if (!/no page|destroyed/i.test(e.message)) ctx.log('missing points: ' + e.message); }
}
module.exports = { listen, tell, owned };
