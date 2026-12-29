// A plugin that runs but can't do its whole job says so on its card.   node tests/warningtest.js [folder for a picture]
const fs = require('fs'), path = require('path'), assert = require('assert'), edge = require('./edge');
const P = path.join(__dirname, '../plugins/PluginsV2/');
const ui = '(function(){' + ['mark.js', 'themes.js', 'providers.js', 'ui.js'].map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
const warning = "Claude's error reports may still be on. Their setting could not be changed: not found in this version of Claude";
const plugins = [
  { name: 'NoTrace', core: true, enabled: true, started: true, warning, description: 'Turns off Claude telemetry.', settings: [] },
  { name: 'Undo', core: true, enabled: true, started: true, warning: null, description: 'Undo.', settings: [] },
];
(async () => {
  const page = await edge('<!doctype html><meta charset=utf8><body style="background:#1f1e1d;color:#eee;font-family:sans-serif"></body>', { shots: process.argv[2] });
  try {
    await page.ev(ui + ';0');
    await page.ev(`__ClaudePluginsV2.open();__ClaudePluginsV2.render({plugins:${JSON.stringify(plugins)}});0`);
    await page.nap(300);
    const state = name => page.ev(`(()=>{const s=document.querySelector('[data-plugin=${name}] .v-state');return [s.textContent,s.classList.contains('v-bad')]})()`);
    assert.deepEqual(await state('NoTrace'), [warning, true]);
    assert.deepEqual(await state('Undo'), ['Built in, always on', false]);
    await page.shot('warning');
    console.log('ok   the card warns'); return 0;
  } catch (e) { console.log('FAIL ' + e.stack.slice(0, 500)); return 1; } finally { await page.close(); }
})().then(code => process.exit(code));
