// Blood, compiled to WebAssembly the first time and whenever the source changes. Without a Blood compiler
// on the PC, an index.wasm next to the source is used.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const wasm = require('./wasm');

const KIT = path.join(__dirname, '../blood');

module.exports = {
  name: 'Blood',
  ext: 'blood',
  startTimeout: 180000,
  async command(file, tools) {
    const dir = path.dirname(file);
    const sources = fs.readdirSync(dir).filter(n => n.endsWith('.blood')).sort().map(n => [n, fs.readFileSync(path.join(dir, n))]);
    const kit = fs.readdirSync(KIT).map(n => [n, fs.readFileSync(path.join(KIT, n))]);
    const hash = crypto.createHash('sha256');
    for (const [n, body] of [...kit, ...sources]) hash.update(n + '\0' + body.length + '\0').update(body);
    const work = path.join(tools.cacheDir, 'blood-' + path.basename(dir));
    const out = path.join(work, hash.digest('hex').slice(0, 16) + '.wasm');
    if (!fs.existsSync(out)) {
      let blood;
      try { blood = tools.program('blood'); } catch (e) {
        const ready = path.join(dir, 'index.wasm');
        if (fs.existsSync(ready)) return wasm.command(ready, tools);
        throw e;
      }
      fs.rmSync(work, { recursive: true, force: true });
      const src = path.join(work, 'src');
      fs.mkdirSync(src, { recursive: true });
      for (const [n, body] of [...kit, ...sources]) fs.writeFileSync(path.join(src, n), body);
      tools.log('compiling Blood');
      await new Promise((yes, no) => execFile(blood, ['build', 'plugin', '--release', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', 'plugin.wasm'], {
        cwd: src, windowsHide: true, timeout: this.startTimeout - 5000, maxBuffer: 1 << 24,
        env: { ...process.env, PATH: process.env.PATH + ';C:\\Program Files\\LLVM\\bin' },
      }, (e, so, se) => e ? no(new Error('Blood: ' + ((so + se).trim() || e.message).slice(0, 1500))) : yes()));
      fs.renameSync(path.join(src, 'plugin.wasm'), out);
    }
    return wasm.command(out, tools);
  },
};
