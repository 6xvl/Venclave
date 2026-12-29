'use strict';
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');
const { parsePrompt, settingSpecs, buildPrompt } = require('./sections');

const PROMPT_PATH = path.join(__dirname, 'custom_system_prompt.txt');
const SECTIONS = (() => {
  try { return parsePrompt(fs.readFileSync(PROMPT_PATH, 'utf8')); } catch (e) { return []; }
})();
const SETTINGS = settingSpecs(SECTIONS);

let active = null;

module.exports = definePlugin({
  name: 'CustomPrompt',
  description: 'Replaces the built-in claude_code Code-tab system preset with custom_system_prompt.txt for every new session. Each prompt section has its own switch and text field; Claude desktop\'s per-session append is preserved.',
  defaultEnabled: true,
  settings: SETTINGS,
  start(ctx) {
    if (active) return;
    const Module = process.mainModule.require('module');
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
            const appAppend = typeof opts.systemPrompt.append === 'string' ? opts.systemPrompt.append : '';
            const desktopOn = await ctx.venclave.setting('desktopOn');
            const desktopOverride = await ctx.venclave.setting('desktopOverride');
            const desktopText = await ctx.venclave.setting('desktopText');
            const appendText = !desktopOn ? '' : (desktopOverride || !appAppend ? desktopText : appAppend);
            const prompt = await buildPrompt(ctx.venclave, SECTIONS, { skip: new Set(['desktop']) });
            const finalPrompt = appendText ? prompt.trimEnd() + '\n\n' + appendText.replace(/^\n+/, '') : prompt;
            if (finalPrompt.length > 100) {
              opts.systemPrompt = { type: 'custom', prompt: finalPrompt, snapshot: false };
              log(`changed session=${options && options.sessionId} chars=${finalPrompt.length} append=${appendText.length}`);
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
    return { armed: !!(active && active.proto), waiting: !!(active && active.timer), sections: SECTIONS.length };
  },
});
