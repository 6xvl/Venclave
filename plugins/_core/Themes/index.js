// Colours, sizes and fonts for Claude's pages. A theme is a file with a few colours for light and for dark mode; page.js
// works the rest out in the page, from Claude's own styles. The panel's Themes tab shows `status` and saves the settings.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { definePlugin } = require('../../_api');
const check = require('./check');

const PLAIN = 'claude';   // Claude's own look: its file is only for the picture in the tab
const BEST = ['heaven', 'halo', 'blaze', 'mono', 'iris', 'sakura'];
const BIGGEST = 64 * 1024;
let active = null;
const FONTS = Symbol.for('venclave.fontList');   // outlives this file, which is loaded anew after every change

function read(dir, own) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => /^[\w-]{1,60}\.json$/.test(f)).sort(); } catch (e) {}
  return files.map(f => {
    const id = f.slice(0, -5), file = path.join(dir, f);
    try {
      const is = fs.statSync(file);
      if (!is.isFile() || is.size > BIGGEST) throw new Error('it is no theme file');
      return { id, own, ...check(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))) };
    } catch (e) { return { id, own, name: id, error: `${f}: ${e.message}` }; }
  });
}

// The user's own win over ours with the same file name, but Claude's own look stays.
function all(dirs) {
  const found = new Map(read(dirs.ours, false).map(t => [t.id, t]));
  for (const t of read(dirs.own, true)) if (t.id !== PLAIN) found.set(t.id, t);
  const rank = t => {
    if (t.id === PLAIN) return -1;
    const best = BEST.indexOf(t.id);
    return best >= 0 ? best : BEST.length + Number(!t.own);
  };
  return [...found.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .map(t => ({ ...t, more: rank(t) > BEST.length }));
}

// What the page needs: the settings, with the two chosen themes' colours (null for Claude's own).
function wanted(st) {
  const themes = all(st);
  const half = m => { const t = themes.find(x => x.id === st.chosen[m] && !x.error); return t && t.id !== PLAIN ? t[m] : null; };
  return { ...st.chosen, light: half('light'), dark: half('dark') };
}

// Windows knows the fonts, and which have letters of one width; asked once. In Claude's page it would take two seconds to find
// out, since each font is loaded for it, and the window stands still for as long.
function askFonts() {
  if (globalThis[FONTS]) return;
  globalThis[FONTS] = [];
  const ask = `Add-Type -AssemblyName System.Drawing, PresentationCore; [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $on = [Drawing.Graphics]::FromImage([Drawing.Bitmap]::new(1, 1)); $as = [Drawing.StringFormat]::GenericTypographic
    foreach ($f in [Drawing.Text.InstalledFontCollection]::new().Families) {
      $same = 0
      try {
        $style = 0, 1, 2, 3 | Where-Object { $f.IsStyleAvailable($_) } | Select-Object -First 1
        $font = [Drawing.Font]::new($f, 40, [Drawing.FontStyle]$style, [Drawing.GraphicsUnit]::Pixel)
        $i = $on.MeasureString('iiii', $font, 9999, $as).Width; $w = $on.MeasureString('WWWW', $font, 9999, $as).Width
        if ($i -gt 0 -and [Math]::Abs($i - $w) -lt 0.5) {
          # Fonts of icons have no letters.
          $glyphs = $null; $known = [Windows.Media.Typeface]::new($f.Name).TryGetGlyphTypeface([ref]$glyphs)
          if (-not $known -or $glyphs.CharacterToGlyphMap.ContainsKey(105)) { $same = 1 }
        }
        $font.Dispose()
      } catch {}
      "$same$($f.Name)"
    }`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ask], { windowsHide: true, timeout: 20000 }, (e, out) => {
    globalThis[FONTS] = e ? null : out.split(/\r?\n/).filter(Boolean).map(l => ({ name: l.slice(1), fixed: l[0] === '1' }));
  });
}

const SETTINGS = {
  light: { type: 'text', label: 'Theme in light mode', default: PLAIN },
  dark: { type: 'text', label: 'Theme in dark mode', default: PLAIN },
  contrast: { type: 'number', label: 'Contrast', min: 50, max: 150, step: 5, default: 100 },
  glass: { type: 'number', label: 'Glass opacity', min: 40, max: 100, step: 5, default: 100 },
  width: { type: 'text', label: 'Chat width', default: '' },
  font: { type: 'text', label: 'Interface font', default: '' },
  size: { type: 'text', label: 'Text size', default: '' },
  mono: { type: 'text', label: 'Code font', default: '' },
  monoSize: { type: 'text', label: 'Code size', default: '' },
  wrap: { type: 'switch', label: 'Word wrap', default: false },
  faces: { type: 'switch', label: 'Show who answers', default: false },
};

module.exports = definePlugin({
  name: 'Themes',
  description: 'Colours and fonts for Claude, chosen in the Themes tab.',
  defaultEnabled: true,
  settings: SETTINGS,
  async start(ctx) {
    const st = { ours: path.join(ctx.pluginDir, 'themes'), own: path.join(ctx.userDir, 'themes'), chosen: {}, pages: new Map(), watch: null, soon: null };
    for (const key of Object.keys(SETTINGS)) st.chosen[key] = await ctx.venclave.setting(key);
    const script = `(function(){${['../icons.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n')}\n})()`;
    const { app, webContents } = ctx.electron;
    const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) { return false; } };
    const run = (wc, code) => { if (claude(wc)) Promise.resolve(wc.executeJavaScript(code, true)).catch(() => {}); };
    const put = () => `window.__VenclaveThemes && window.__VenclaveThemes.apply(${JSON.stringify(wanted(st))});0`;
    st.apply = () => { if (active === st) for (const wc of st.pages.keys()) run(wc, put()); };
    st.leave = () => {
      app.removeListener('web-contents-created', st.made);
      for (const [wc, { load, gone }] of st.pages) if (!wc.isDestroyed()) { wc.removeListener('dom-ready', load); wc.removeListener('destroyed', gone); run(wc, 'window.__VenclaveThemes && window.__VenclaveThemes.leave();0'); }
    };
    const track = wc => {
      const load = () => { if (active === st) run(wc, script + ';' + put()); };
      wc.on('dom-ready', load);
      const gone = () => st.pages.delete(wc);
      wc.once('destroyed', gone);
      st.pages.set(wc, { load, gone });
      load();
    };
    st.made = (_e, wc) => track(wc);
    active = st;
    app.on('web-contents-created', st.made);
    webContents.getAllWebContents().forEach(track);
    this.look(st);
    askFonts();
  },
  // A theme file changed by hand shows at once.
  look(st) {
    if (st.watch || !fs.existsSync(st.own)) return;
    st.watch = fs.watch(st.own, () => { clearTimeout(st.soon); st.soon = setTimeout(st.apply, 200); });
    st.watch.on('error', () => { st.watch.close(); st.watch = null; });
  },
  stop() {
    const st = active;
    active = null;
    if (!st) return;
    clearTimeout(st.soon);
    if (st.watch) st.watch.close();
    st.leave();
  },
  status() {
    const themes = active ? all(active) : [];
    const chosen = Object.fromEntries(['light', 'dark'].map(mode => [mode,
      !active ? null : themes.find(t => t.id === active.chosen[mode] && !t.error)?.id || PLAIN,
    ]));
    return { themes, chosen, fonts: globalThis[FONTS] || [] };
  },
  // The folder for the user's own themes.
  folder() {
    if (!active) throw new Error('Themes is not running');
    fs.mkdirSync(active.own, { recursive: true });
    this.look(active);
    return active.own;
  },
  // Writes a theme there and returns its id: over the one it was made from if that is the user's own, else beside it.
  save(id, theme) {
    const t = check(theme), dir = this.folder(), now = all(active);
    const text = JSON.stringify(t, null, 2) + '\n';
    if (now.some(x => x.own && x.id === id)) {
      const file = path.join(dir, id + '.json');
      fs.writeFileSync(file + '.tmp', text);
      fs.renameSync(file + '.tmp', file);
      return id;
    }
    const base = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
    let free = base;
    for (let n = 2; now.some(x => x.id === free) || fs.existsSync(path.join(dir, free + '.json')); n++) free = `${base}-${n}`;
    fs.writeFileSync(path.join(dir, free + '.json'), text, { flag: 'wx' });
    return free;
  },
});
