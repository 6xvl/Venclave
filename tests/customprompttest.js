// The custom prompt: split into parts, changed in the settings, and put back together for a new chat.
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const from = path.join(__dirname, '../plugins'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-prompt-'));
fs.mkdirSync(home + '/loader'); fs.copyFileSync(from + '/_api.js', home + '/_api.js');

// Starts the plugin with this prompt file and these choices, and says what a new chat gets.
async function chat(file, chosen = {}, append = 'FROM CLAUDE') {
  const dir = fs.mkdtempSync(home + '/p-'); fs.cpSync(from + '/CustomPrompt', dir, { recursive: true });
  fs.rmSync(dir + '/custom_system_prompt.txt', { force: true }); if (file !== null) fs.writeFileSync(dir + '/custom_system_prompt.txt', file);
  class LocalSessionManager { async buildStartSdkOptions() { return { sdkOptions: { systemPrompt: { type: 'preset', preset: 'claude_code', append } } }; } }
  const Module = require('module'); Module._cache['fake-claude'] = { exports: { LocalSessionManager } };
  const plugin = require(dir), specs = plugin.settings || {};
  const setting = async key => { if (!specs[key]) throw new Error('There is no setting ' + key); return key in chosen ? chosen[key] : specs[key].default; };
  plugin.start({ root: home, pluginDir: dir, venclave: { setting } });
  try { return (await new LocalSessionManager().buildStartSdkOptions({ sessionId: 'x' })).sdkOptions.systemPrompt; } finally { plugin.stop(); delete Module._cache['fake-claude']; }
}
const long = 'Be kind and clear. '.repeat(10).trim(), desktop = 'You are running inside the Claude desktop app (Code tab).';
const usual = `${long}\n\n# Harness\nH\n\n# Memory\nM\n\n${desktop}\nOLD`;

(async () => {
  assert.equal((await chat(usual)).prompt, `${long}\n\n# Harness\nH\n\n# Memory\nM\n\nFROM CLAUDE`);
  assert.equal((await chat(usual, { harnessOn: false, memoryText: '# Memory\nmine' })).prompt, `${long}\n\n# Memory\nmine\n\nFROM CLAUDE`);
  assert.equal((await chat(usual, { desktopOn: false })).prompt.trimEnd(), `${long}\n\n# Harness\nH\n\n# Memory\nM`);
  assert.equal((await chat(usual, { desktopOverride: true })).prompt, `${long}\n\n# Harness\nH\n\n# Memory\nM\n\n${desktop}\nOLD`);
  assert.equal((await chat(usual, { introOn: false, harnessOn: false, desktopOn: false })).prompt.trimEnd(), '# Memory\nM');   // short is fine
  assert.equal((await chat(usual, { introOn: false, harnessOn: false, memoryOn: false, desktopOn: false })).preset, 'claude_code');   // nothing is not
  // Somebody's own file: no known headings, another order, or a heading that only looks like one of ours.
  assert.equal((await chat(long)).prompt, `${long}\n\nFROM CLAUDE`);
  assert.equal((await chat(`${long}\n\n# Memory\nM\n\n# Harness\nH`)).prompt, `${long}\n\n# Memory\nM\n\n# Harness\nH\n\nFROM CLAUDE`);
  assert.equal((await chat(`${long}\n\n## Memory\nsmall\n\n# Memory tips\nT`)).prompt, `${long}\n\n## Memory\nsmall\n\n# Memory tips\nT\n\nFROM CLAUDE`);
  // Claude's part can load after the plugin. Stopping has to take the plugin out of it then too.
  {
    const dir = fs.mkdtempSync(home + '/late-'); fs.cpSync(from + '/CustomPrompt', dir, { recursive: true }); fs.writeFileSync(dir + '/custom_system_prompt.txt', usual);
    const Module = require('module'), plugin = require(dir), own = async () => ({}); class LocalSessionManager {} LocalSessionManager.prototype.buildStartSdkOptions = own;
    plugin.start({ root: home, pluginDir: dir, venclave: {} }); assert.equal(plugin.status().waiting, true);
    Module._cache['fake-late'] = { exports: { LocalSessionManager } };
    for (let i = 0; i < 40 && LocalSessionManager.prototype.buildStartSdkOptions === own; i++) await new Promise(r => setTimeout(r, 100));
    assert.notEqual(LocalSessionManager.prototype.buildStartSdkOptions, own); const now = plugin.status(); plugin.stop(); delete Module._cache['fake-late'];
    assert.equal(LocalSessionManager.prototype.buildStartSdkOptions, own); assert.deepEqual([now.armed, now.waiting], [true, false]);
  }
  // Without a file Claude keeps its own.
  assert.equal((await chat(null)).preset, 'claude_code');
  console.log('customprompttest: the parts, the choices, own files and no file work');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(home, { recursive: true, force: true }));
