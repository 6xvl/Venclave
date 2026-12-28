const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'GPTRoute',
  description: 'Patches child_process.spawn for Claude Code sessions: native Claude gets the imagegen MCP tool, gpt-* models route through the local bridge.',
  defaultEnabled: true,
  start(ctx) {
    if (active) return;
    const cp = process.mainModule.require('child_process');
    const http = process.mainModule.require('http');
    if (cp.__gptRoute) { cp.spawn = cp.__gptRoute; cp.__gptRoute = undefined; }
    if (globalThis.__bridgeBeat) { clearInterval(globalThis.__bridgeBeat); globalThis.__bridgeBeat = undefined; }

    const CFG = ctx.pluginDir + '\\imagegen_mcp.json';
    const IMG_TOOL = 'mcp__imagegen__generate_image';
    const orig = cp.spawn;

    globalThis.__bridgeUp = false;
    function ping() {
      const req = http.request({ host: '127.0.0.1', port: 8113, path: '/v1/messages/count_tokens', method: 'POST', timeout: 1500 },
        res => { globalThis.__bridgeUp = res.statusCode > 0; res.resume(); });
      req.on('error', () => { globalThis.__bridgeUp = false; });
      req.on('timeout', () => { globalThis.__bridgeUp = false; req.destroy(); });
      req.end('{"model":"gpt-6-astra","messages":[]}');
    }
    ping();
    const beat = setInterval(ping, 4000);
    if (beat.unref) beat.unref();

    globalThis.__spawnLog = globalThis.__spawnLog || [];
    const wrapper = function (cmd, args, opts) {
      try {
        if (/claude-code/i.test(String(cmd)) && Array.isArray(args) && opts && typeof opts === 'object') {
          const list = args.slice();
          const model = (list.find(a => typeof a === 'string' && a.startsWith('--model=')) ?? '').slice(8);
          const isGpt = /^gpt-/i.test(model);
          const up = globalThis.__bridgeUp;
          let how = 'native';

          if (isGpt && up) {
            how = 'gpt-bridge';
            opts = { ...opts, env: { ...(opts.env ?? process.env), ANTHROPIC_BASE_URL: 'http://127.0.0.1:8113' } };
          } else if (!isGpt && up && !list.includes('--mcp-config') && process.mainModule.require('fs').existsSync(CFG)) {
            how = 'native+imagegen';
            const ai = list.findIndex(a => typeof a === 'string' && a.startsWith('--allowedTools='));
            if (ai >= 0) list[ai] = list[ai] + ',' + IMG_TOOL;
            else { const j = list.indexOf('--allowedTools'); if (j >= 0 && typeof list[j + 1] === 'string') list[j + 1] += ',' + IMG_TOOL; }
            list.push('--mcp-config', CFG);
          }

          globalThis.__spawnLog.push({ at: new Date().toISOString(), model, how });
          if (globalThis.__spawnLog.length > 200) globalThis.__spawnLog.splice(0, globalThis.__spawnLog.length - 200);
          return orig.call(this, cmd, list, opts);
        }
      } catch (e) { globalThis.__gptRouteErr = String(e); }
      return orig.apply(this, arguments);
    };
    cp.spawn = wrapper;
    cp.__gptRoute = orig;
    active = { cp, orig, wrapper, beat };
  },
  stop(ctx) {
    if (!active) return;
    const { cp, orig, wrapper, beat } = active;
    try { clearInterval(beat); } catch (e) {}
    try { if (cp.spawn === wrapper) cp.spawn = orig; } catch (e) {}
    if (cp.__gptRoute === orig) cp.__gptRoute = undefined;
    globalThis.__bridgeUp = false;
    active = null;
  },
  status() {
    return { bridgeUp: globalThis.__bridgeUp === true, spawnsLogged: (globalThis.__spawnLog || []).length };
  },
});
