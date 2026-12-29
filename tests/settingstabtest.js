// The Venclave entry in Claude's settings, in Edge on a page built like them (settingspage.js), with a stand-in for Updates.
//   node settingstabtest.js [folder for pictures] [Claude's stylesheet, for pictures that look like the app]
const fs = require('fs'), path = require('path'), assert = require('assert');
const edge = require('./edge'), settings = require('./settingspage');
const PLUGIN = path.join(__dirname, '../plugins/_core/SettingsTab'), plugin = require(PLUGIN), { run } = require('../plugins/_core/updating');
const [, , shots, sheet] = process.argv, claude = sheet ? fs.readFileSync(sheet, 'utf8') : '';
const until = async (what, fn, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 40))) if (await fn()) return; throw new Error('never: ' + what); };

const START = { version: '0.1.6', auto: true, install: true, atStart: false, checked: new Date().setHours(9, 41), quiet: false, busy: null, failed: '', offer: null, done: null, unfinished: false };
const OFFER = { version: '0.2.0', files: true, installer: false, kept: 0, held: 0 };
let status, asked, page;
const tell = more => { Object.assign(status, more); for (const fn of run().heard) fn({ ...status }); };
const module_ = { status: () => ({ ...status }), check: async () => { asked.push('check'); }, update: async () => { asked.push('update'); }, page: () => 'https://github.com/x' };
globalThis.__claudePlugins = { entries: new Map([['Updates', { started: true, module: module_ }]]), async setSetting(name, key, value) {
  asked.push([name, key, value]);
  if (name === 'Introduce') this.entries.get(name).gate.settings.get = () => value;
  else tell({ [key]: value });
} };

async function on(mode, work, { width = 1100, height = 860, before = '' } = {}) {
  const log = [], events = {};
  status = { ...START }; asked = [];
  page = await edge(settings(mode, { claude }), { width, height, shots });
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/new', on(e, fn) { events[e] = fn; }, removeListener(e) { delete events[e]; }, executeJavaScript: code => page.ev(code) };
  const ctx = { pluginDir: PLUGIN, log: t => log.push(t), electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] }, shell: { openExternal: u => asked.push(u) } } };
  try {
    await page.ev(`window.errors=[];onerror=m=>{errors.push(m)};window.watching=0;{const O=MutationObserver;window.MutationObserver=class extends O{observe(...a){watching++;super.observe(...a)}disconnect(){watching--;super.disconnect()}}};${before};0`);
    plugin.start(ctx); await until('it is in the page', () => page.ev('!!window.__VenclaveTab'));
    await work({ log, events });
    assert.deepEqual(await page.ev('errors'), []);
  } finally { plugin.stop(); await page.close(); }
}
const ENTRY = '[data-venclave-entry]', TAB = '#venclave-tab', ROWS = '[data-testid=settings-nav-row],[role=tab]';
const text = s => page.ev(`(document.querySelector('${s}')||{}).textContent||''`), count = s => page.ev(`document.querySelectorAll('${s}').length`);
const row = name => page.ev(`(b=>{document.querySelectorAll('#hit').forEach(e=>e.removeAttribute('id'));b.id='hit';0})([...document.querySelectorAll('nav button,[role=tab],${TAB} button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='${name}'))`).then(() => '#hit');
const press = async name => page.click(await row(name));
const current = () => page.ev(`[...document.querySelectorAll('[aria-current=page],[role=tab][aria-selected=true]')].map(e=>e.textContent).join()`);
const claudes = () => page.ev(`(p=>!!p&&p.checkVisibility())(document.querySelector('[data-perf-region=settings_panel]'))`);
const opened = async () => { await page.ev('Claude.open();0'); await until('the entry', () => count(ENTRY)); };
const ours = async () => { await page.click(ENTRY); await until('our page', () => count(TAB)); };
const both = async (name, why) => { assert.equal(await current(), name, why); assert.equal(await claudes(), name !== 'Venclave', why); assert.equal(await count(TAB), name === 'Venclave' ? 1 : 0, why); };

const tests = {
  async 'loaded anew together with Updates it is there, and says what Updates tells it later'() {
    const { status: says } = module_; let stopping = true;
    module_.status = () => { if (stopping) throw new Error('Updates is not running'); return says(); };
    try { await on('dark', async () => { stopping = false; tell({}); await opened(); await ours(); await until('the version', async () => (await text(TAB)).includes('0.1.6')); }); }
    finally { module_.status = says; }
  },

  async 'the entry is one more row, and Claude\'s own stay as they are'() {
    await on('dark', async () => {
      const own = `[...document.querySelectorAll('nav li:not(:has(${ENTRY}))')].map(e=>e.outerHTML).join()`;
      await page.ev('Claude.open();window.was=' + own + ';0'); await until('the entry', () => count(ENTRY));
      assert.equal(await page.ev(own + '===was'), true);
      assert.deepEqual(await page.ev(`[...document.querySelectorAll('nav button')].map(b=>b.textContent).slice(-2)`), ['Code', 'Venclave']);
      assert.equal(await page.ev(`document.querySelector('${ENTRY}').className===document.querySelector('nav button:not([aria-current])').className`), true);
      assert.equal(await count(`nav ${ENTRY} [data-cds=Icon] svg`), 1); assert.equal(await count('nav [data-testid=settings-nav-row]'), 11, 'it does not pass for one of Claude\'s');
    });
  },

  async 'which one is open is right in both directions'() {
    await on('dark', async () => {
      await opened(); await both('Appearance'); await ours(); await both('Venclave');
      await press('Usage'); await both('Usage'); await ours(); await both('Venclave', 'again');
      await press('Usage'); await both('Usage', 'the one that was open before'); assert.equal(await page.ev(`document.querySelector('${ENTRY}').className.includes('current-nav-row')`), false);
      await ours(); await page.ev(`Claude.go('Privacy');0`); await until('Claude opened another one', async () => await current() === 'Privacy'); await both('Privacy');
      await ours(); await page.ev(`(i=>{i.value='the';i.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('[data-settings-search]'));0`); await both('Privacy', 'a search is about Claude\'s pages');
    });
  },

  async 'it comes back when the list is drawn anew, and settings open on Claude\'s page'() {
    await on('dark', async () => {
      await opened(); await page.ev('Claude.again();0'); await until('it is back', () => count(ENTRY)); assert.equal(await count(ENTRY), 1);
      await ours(); await page.ev('Claude.again();0'); await until('it is back', () => count(ENTRY)); await until('Claude\'s page', claudes); await both('Appearance');
      await ours(); await page.ev('history.back();0'); await until('Back closes them', async () => !await count('[role=dialog]')); await opened(); await both('Appearance');
      for (let i = 0; i < 3; i++) { await page.ev('Claude.close();0'); await until('closed', async () => !await count('[role=dialog]')); await opened(); assert.equal(await count(ENTRY), 1); }
      await page.ev('Claude.close();0'); assert.equal(await page.ev('watching'), 0);
    });
  },

  async 'nothing is watched but the list, and only while our page shows'() {
    await on('dark', async () => {
      assert.equal(await page.ev('watching'), 0); await opened(); assert.equal(await page.ev('watching'), 0); await ours(); assert.equal(await page.ev('watching'), 1);
      await press('Usage'); assert.equal(await page.ev('watching'), 0);
    });
  },

  async 'the keyboard is enough'() {
    await on('dark', async () => {
      await opened(); await page.ev(`[...document.querySelectorAll('nav button')].at(-2).focus();0`);
      const at = () => page.ev(`(e=>e.getAttribute('aria-label')||e.textContent)(document.activeElement)`);
      await page.key('Tab', 9); assert.equal(await at(), 'Venclave'); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await both('Venclave');
      const seen = []; for (let i = 0; i < 4; i++) { await page.key('Tab', 9); seen.push(await at()); }
      assert.deepEqual(seen, ['Close', 'Check now', 'Look for updates', 'Update automatically']);
      await page.key('Escape', 27); await until('Escape closes them', async () => !await count('[role=dialog]'));
    });
  },

  async 'the switches are those of the plugin card, whoever turns them'() {
    await on('dark', async () => {
      const is = async () => page.ev(`[...document.querySelectorAll('${TAB} section:first-of-type [role=switch]')].map(b=>b.getAttribute('aria-checked')+(b.getAttribute('aria-disabled')==='true'?' rests':'')).join()`);
      await opened(); await ours(); assert.equal(await is(), 'true,true');
      await press('Update automatically'); await until('saved', () => asked.length); assert.deepEqual(asked, [['Updates', 'install', false]]); await until('shown', async () => await is() === 'true,false');
      tell({ install: true }); await until('changed on the card', async () => await is() === 'true,true');
      await press('Look for updates'); await until('it keeps what was chosen, and rests', async () => await is() === 'false,true rests');
      asked.length = 0; await press('Update automatically'); await page.nap(100); assert.deepEqual(asked, []);
    });
  },

  async 'the chat switch follows Introduce'() {
    const key = 'Tell new chats about Venclave';
    const button = `${TAB} [role=switch][aria-label="${key}"]`;
    const is = () => page.ev(`(b=>['aria-checked','aria-disabled'].map(k=>b.getAttribute(k)).join())(document.querySelector('${button}'))`);
    const entries = globalThis.__claudePlugins.entries;
    const entry = { started: true, gate: { settings: { get: () => true } } };
    entries.set('Introduce', entry);
    try {
      await on('dark', async () => {
        await opened(); await ours();
        assert.equal(await count(button), 1);
        assert.equal(await is(), 'true,false');
        await press(key);
        await until('saved', () => asked.length);
        assert.deepEqual(asked, [['Introduce', 'tell', false]]);
        await until('shown', async () => await is() === 'false,false');
        entry.started = false; tell({});
        await until('disabled', async () => await is() === 'false,true');
        await press(key); await page.nap(100);
        assert.equal(asked.length, 1);
      });
    } finally { entries.delete('Introduce'); }
  },

  async 'what it says about an update, and its buttons'() {
    await on('dark', async () => {
      const says = async (more, words, buttons) => {
        status = { ...START, ...more }; tell({}); await until(words, async () => words.test(await text(TAB + ' [role=status]')));
        assert.equal(await page.ev(`[...document.querySelectorAll('${TAB} section:first-of-type .t-buttons button')].map(b=>b.textContent+(b.getAttribute('aria-disabled')==='true'?' rests':'')).join()`), buttons, String(words));
      };
      await opened(); await ours(); assert.match(await text(TAB), /Venclave 0\.1\.6/);
      await says({}, /^Up to date\. Last checked at/, 'Check now');
      await press('Check now'); await until('it looks', () => asked.includes('check')); assert.equal(await page.ev('document.activeElement.textContent'), 'Check now');
      await says({ busy: 'check' }, /Looking on GitHub/, 'Check now rests'); assert.equal(await page.ev('document.activeElement.textContent'), 'Check now', 'the button keeps the focus');
      await says({ quiet: true }, /^Last checked.*did not get through/, 'Check now');
      await says({ offer: OFFER, atStart: true }, /0\.2\.0 is out\. It installs itself at the next start/, 'Check now,Update');
      await says({ offer: OFFER }, /0\.2\.0 is out\. Last/, 'Check now,Update'); await press('Update'); await until('it updates', () => asked.includes('update'));
      await says({ busy: 'update' }, /^Updating/, '');
      await says({ offer: OFFER, failed: 'GitHub answered 500' }, /did not work: GitHub answered 500/, 'Check now,Try again');
      await says({ offer: { ...OFFER, files: false, installer: true } }, /new installer/, 'Check now,Open release page'); await press('Open release page'); await until('the page opens', () => asked.includes('https://github.com/x'));
      await says({ done: { version: '0.2.0', restart: true, installer: false }, version: '0.2.0' }, /^Just updated\. Its own part works from the next start/, 'Check now');
      await says({ unfinished: true }, /waiting for the next start/, 'Check now');
      status = null; for (const fn of run().heard) fn(null); await until('Updates is gone', async () => /not running/.test(await text(TAB))); status = { ...START };
    });
  },

  async 'the panel opens when Claude\'s settings are closed'() {
    await on('dark', async () => {
      await opened(); await ours(); await press('Open Venclave panel'); await until('the panel', () => page.ev('window.at')); assert.deepEqual(await page.ev('at'), [0]);
    }, { before: `window.__ClaudePluginsV2={open:()=>{window.at=[document.querySelectorAll('[role=dialog]').length]}}` });
    // Claude asks back and stays open: no panel on top of it.
    await on('dark', async () => { await opened(); await ours(); await page.ev('Claude.close=()=>{};document.querySelector("[aria-label=Close]").replaceWith(Object.assign(document.createElement("button"),{textContent:"x"}));0'); await press('Open Venclave panel'); await page.nap(1900); assert.equal(await page.ev('window.at'), null); assert.equal(await count(TAB), 1); },
      { before: `window.__ClaudePluginsV2={open:()=>{window.at=true}}` });
  },

  async 'in a narrow window it is a tab'() {
    await on('light', async () => {
      await page.ev('Claude.narrow(true);0'); await opened(); assert.equal(await page.ev(`document.querySelector('${ENTRY}').getAttribute('role')`), 'tab');
      await ours(); await both('Venclave'); assert.equal(await page.ev(`document.querySelector('${TAB}').scrollWidth<=document.querySelector('${TAB}').clientWidth`), true);
      assert(await page.ev(`(r=>r.left>=0&&r.right<=innerWidth)(document.querySelector('${ENTRY}').getBoundingClientRect())`), 'it is in sight');
      await press('Privacy'); await both('Privacy'); await ours(); await page.ev('Claude.narrow(false);0'); await until('a row again', () => count('nav ' + ENTRY)); assert.equal(await count(ENTRY), 1); await both('Privacy');
    }, { width: 520, height: 760 });
  },

  async 'settings built in another way: no entry, one line in the log, nothing broken'() {
    for (const change of ['e.removeAttribute("data-testid")', 'e.querySelector("[data-cds=Icon]").remove()']) await on('dark', async ({ log }) => {
      await page.ev(`Claude.open();document.querySelectorAll('[data-testid=settings-nav-row]').forEach(e=>{${change}});0`); await until('the line', () => log.length); await page.ev('Claude.again();0'); await page.nap(300);
      assert.equal(log.length, 1); assert.match(log[0], /built in another way/);
    });
    await on('dark', async ({ log }) => { await page.ev(`Claude.open();document.querySelector('[data-settings-search]').remove();0`); await until('the line', () => log.length, 8000); assert.match(log[0], /no list/); assert.equal(await count(ENTRY), 0); await both('Appearance'); });
  },

  async 'switched off or loaded anew it leaves nothing behind'() {
    await on('dark', async ({ events }) => {
      await page.ev('Claude.open();window.was=document.querySelector("[role=dialog]").cloneNode(true);0'); await until('the entry', () => count(ENTRY)); await ours();
      plugin.stop(); await until('gone', () => page.ev('!window.__VenclaveTab')); assert.equal(await page.ev('document.querySelector("[role=dialog]").isEqualNode(was)'), true);
      assert.deepEqual(events, {}); assert.equal(run().heard.size, 0);
    });
  },

  async 'pictures'() {
    if (!shots) return;
    for (const mode of ['dark', 'light']) for (const [name, width, height] of [['wide', 1100, 780]]) await on(mode, async () => {
      if (name === 'narrow') await page.ev('Claude.narrow(true);0');
      await opened(); await page.nap(900); if (name === 'wide') await page.shot(`${mode}-${name}-claude`);
      await ours(); await page.nap(400); await page.shot(`${mode}-${name}`);
      tell({ offer: OFFER, atStart: true }); await page.nap(200); await page.shot(`${mode}-${name}-update`);
      if (mode === 'light') { tell({ auto: false, offer: { ...OFFER, installer: true }, failed: 'a file did not arrive as GitHub has it' }); await page.nap(300); await page.shot(`${mode}-${name}-long`); }
    }, { width, height, before: 'window.__ClaudePluginsV2={open(){}}' });
  },
};

(async () => {
  const only = process.env.ONLY;
  try { for (const [name, test] of Object.entries(tests)) if (!only || name.includes(only)) { await test(); console.log('ok  ' + name); } }
  catch (e) { console.error(e); process.exitCode = 1; }
  process.exit();
})();
