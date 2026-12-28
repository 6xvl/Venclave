const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'CustomPrompt',
  description: 'Replaces the built-in claude_code Code-tab system preset with custom_system_prompt.txt for every new session.',
  defaultEnabled: true,
  start(ctx) {
    if (active) return;
    const fs = require('fs');
    const Module = process.mainModule.require('module');
    const PROMPT_PATH = ctx.pluginDir + '\\custom_system_prompt.txt';
    const LOG = ctx.root + '\\loader\\custom_prompt.log';
    const log = msg => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`); } catch (e) {} };

    function findProto() {
      for (const mod of Object.values(Module._cache || {})) {
        const cls = mod && mod.exports && mod.exports.LocalSessionManager;
        if (cls && cls.prototype && typeof cls.prototype.buildStartSdkOptions === 'function') return cls.prototype;
      }
      return null;
    }

    function patch(proto) {
      if (proto.__claudeCustomPromptHook) return false;
      const orig = proto.buildStartSdkOptions;
      proto.buildStartSdkOptions = async function (options) {
        const result = await orig.call(this, options);
        try {
          const opts = result && result.sdkOptions;
          if (opts && opts.systemPrompt && opts.systemPrompt.preset === 'claude_code') {
            const prompt = fs.readFileSync(PROMPT_PATH, 'utf8');
            if (prompt.length > 100) {
              opts.systemPrompt = { type: 'custom', prompt, snapshot: false };
              log(`changed session=${options && options.sessionId} chars=${prompt.length}`);
            }
          }
        } catch (e) { log('ERR ' + String(e)); }
        return result;
      };
      proto.__claudeCustomPromptHook = true;
      proto.__claudeCustomPromptOriginal = orig;
      return true;
    }

    let proto = findProto();
    let timer = null;
    if (proto) {
      patch(proto);
      log('armed immediately');
    } else {
      timer = setInterval(() => {
        const p = findProto();
        if (p) {
          patch(p);
          proto = p;
          log('armed after module load');
          clearInterval(timer);
          timer = null;
        }
      }, 1000);
      if (timer.unref) timer.unref();
    }
    active = { proto, timer };
  },
  stop(ctx) {
    if (!active) return;
    const { proto, timer } = active;
    try { if (timer) clearInterval(timer); } catch (e) {}
    try {
      if (proto && proto.__claudeCustomPromptHook && proto.__claudeCustomPromptOriginal) {
        proto.buildStartSdkOptions = proto.__claudeCustomPromptOriginal;
        delete proto.__claudeCustomPromptOriginal;
        delete proto.__claudeCustomPromptHook;
      }
    } catch (e) {}
    active = null;
  },
  status() {
    return { armed: !!(active && active.proto), waiting: !!(active && active.timer) };
  },
});
