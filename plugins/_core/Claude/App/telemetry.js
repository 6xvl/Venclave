// Finds the function in Claude's code that returns its settings, telemetry included. Names in there change with every build,
// so the start is a message that stands in the function which reads them.
const fs = require('fs');

const MESSAGE = 'could not tell the open pages that telemetry is allowed';
// Only functions that do nothing but return the settings, such as function J(e){return Nqt(Ch(),e)}
const returns = name => new RegExp(`^function [\\w$]+\\([\\w$]*\\)\\{return (?:[\\w$]+\\()?${name}\\(\\)(?:,[\\w$]+\\))?(?:\\.config)?\\}$`);
const ANY = returns('[\\w$]+');

async function readerIn(file) {
  const bytes = await fs.promises.readFile(file), at = bytes.indexOf(MESSAGE);
  return at < 0 ? null : [...bytes.toString('latin1', Math.max(0, at - 2000), at).matchAll(/function ([\w$]+)\(\)\{/g)].at(-1)?.[1];
}

async function find(modules) {
  for (const [file, m] of Object.entries(modules)) {
    if (!file.includes('.vite')) continue;
    let found = [];
    try { found = Object.values(m.exports).filter(f => typeof f === 'function' && ANY.test(Function.prototype.toString.call(f))); } catch (e) {}
    const name = found.length && await readerIn(file).catch(() => null);
    if (!name) continue;
    const mine = returns(name.replace(/\$/g, '\\$'));
    for (const f of found) {
      if (!mine.test(Function.prototype.toString.call(f))) continue;
      try { if (typeof f().telemetry.disableEssential === 'boolean') return f; } catch (e) {}
    }
  }
  throw new Error('not found in this version of Claude');
}

const telemetry = require('./point')('telemetry settings', 'blocking error reports', [MESSAGE, 'disableEssential']);
const crashUpload = () => process.mainModule.require('electron').crashReporter.getUploadToServer();
const sentry = {
  get off() { return globalThis.__sentryEgressClientOff; },
  set off(value) { globalThis.__sentryEgressClientOff = value; },
};
function consent(value) {
  const setting = value === 'granted' ? "'granted'" : JSON.stringify(value);
  return `(function(){try{var r=window.DD_RUM;if(r&&typeof r.setTrackingConsent==='function'){r.setTrackingConsent(${setting});return true;}return false;}catch(e){return false;}})();`;
}
module.exports = { find, telemetry, crashUpload, sentry, consent };
