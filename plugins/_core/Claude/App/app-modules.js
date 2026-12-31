const fs = require('fs'), path = require('path');

// The app loads some modules when first needed. One that is not loaded yet is looked for beside the others.
const loadedModule = (modules, is) => { for (const m of Object.values(modules)) { try { if (is(m.exports)) return m.exports; } catch (e) {} } return null; };
async function unloadedModule(modules, load, is, written) {
  const beside = Object.keys(modules).find(f => /[\\/]index\.chunk-[^\\/]*\.js$/.test(f));
  if (!beside) return null;
  const folder = path.dirname(beside);
  const files = (await fs.promises.readdir(folder)).filter(f => /^index\.chunk-.*\.js$/.test(f)).map(f => path.join(folder, f));
  // The first read of a file takes Windows about 16 ms, and there are hundreds: together they take a third of that.
  for (let i = 0; i < files.length; i += 32) {
    const some = files.slice(i, i + 32), texts = await Promise.all(some.map(f => fs.promises.readFile(f, 'utf8').catch(() => '')));
    for (const [at, text] of texts.entries()) if (written(text)) try { const made = load(some[at]); return is(made) ? made : null; } catch (e) {}
  }
  return null;
}

module.exports = { loadedModule, unloadedModule };
