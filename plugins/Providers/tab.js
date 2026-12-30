// What the Providers tab shows and what its buttons do. A key comes in here once and never goes out again: not in a status, not in
// an answer, not in an error.
const services = require('./services');
const { address, isNear } = require('./address');
const { checked, binding } = require('./keys');
const engines = require('../_core/engines-here');
const { test, probe, bound, made } = require('./own');
const { EARLIER } = require('../_core/known');
const { SHAPES } = require('./records');
const RULE = require('./agents-plugin/called.json');

const RESERVED = [EARLIER, 'claude', 'anthropic', 'tab', ...Object.keys(RULE.names)];
const slug = name => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 24).replace(/-+$/, '') || 'provider';
const oops = (field, error) => Object.assign(new Error(error), { field });

// How it is in words, how to colour that, and what to do about it.
function stateOf({ on, broken, builtIn, local, near, needsKey, state, models, name }) {
  if (broken) return ['Can\'t be read', 'bad', `Its file in Venclave's data folder can't be read: ${broken}. ${builtIn ? 'Reset it' : 'Remove it'} to start over.`];
  if (!on) return ['Off', 'off', ''];
  if (needsKey) return ['Key needed', 'step', 'Paste your key here.'];
  return ({
    checking: ['Checking', 'off', ''],
    key: ['Key needed', 'step', `${name} answers only with a key. Paste it here.`],
    login: ['Not signed in', 'step', 'Open the Codex app and sign in with ChatGPT. Then press Check now.'],
    refused: ['Key refused', 'bad', `${name} doesn't take this key. Get a new one and paste it here.`],
    down: local ? ['Not running', 'off', 'It comes into the model menu by itself when it runs.']
      : near ? ['Not running', 'step', 'Start the server, then press Check now.'] : ['No answer', 'step', `${name} doesn't answer. Check your internet, or try again later.`],
    nolist: models ? ['Ready, not tested', 'good', ''] : ['No models yet', 'step', `${name} gives no list of its models. Add one by its name below.`],
    ready: models ? ['Ready', 'good', ''] : ['No models yet', 'step', local ? 'Load a model there.' : `${name} has none to offer. You can add one by its name below.`],
  })[state] || ['Not checked yet', 'off', ''];
}

const logoFor = require('../_core/logos');

module.exports = function tab({ accounts, logins, builtIn, providers, records, keys, states, keyOf, known, keyInFile, check, build, show, chats, browse }) {
  let rev = 0, last = '', held = null, line = Promise.resolve();   // held: a key that was typed for a provider still being added

  function row(id) {
    const own = !Object.hasOwn(builtIn, id), record = records.read(id) || {}, broken = record.broken || '';
    const p = providers[id] || (own ? null : builtIn[id]), service = services[record.service], on = Object.hasOwn(providers, id);
    const name = own ? record.name || (service ? service.name : (known.providers()[id] || {}).name || id) : p.title || p.name;
    if (record.provider === 'claude') {
      const at = states.get(id) || {};
      const word = !on ? 'Off' : ({ login: 'Not signed in', ready: 'Signed in', missing: 'Folder missing', checking: 'Checking' })[at.state] || 'Status unknown';
      return { id, name, provider: 'claude', own, on, models: [], chats: chats(id), word, tone: !on ? 'off' : at.state === 'ready' ? 'good' : 'step',
        next: on && (at.detail || 'Sign in, then press Check now.'), checked: at.at || 0, handed: !!logins.get(id) };
    }
    const local = Boolean(record.discovered) || (!own && !!p.list && !p.key), near = own && !record.folder && !service && !broken && isNear(record.url);
    const key = record.folder ? false : own ? !!keys.get(id, bound(record)) : !!p.key && !!keyOf(p), hidden = new Set(record.hidden);
    const listed = record.folder ? Object.entries((p || made(id, record)).models).map(([model, name]) => ({ id: model.slice(id.length + 1), name })) : own ? [...new Map([...((record.seen || {}).models || []), ...(record.models || [])].map(m => [m.id, m])).values()] : Object.entries(p.models).map(([model, name]) => ({ id: model, name }));
    const models = listed.map(m => ({ id: m.id, name: m.name || m.id, on: !hidden.has(m.id), hand: !!(record.models || []).some(h => h.id === m.id) }));
    const at = states.get(id) || {}, takesKey = !record.folder && (own || !!p.key);
    const [word, tone, next] = stateOf({ on, broken, builtIn: !own, local, near, needsKey: takesKey && !key && !near, state: at.state, models: models.length, name });
    const login = record.folder && `$env:CODEX_HOME='${record.folder.replaceAll("'", "''")}'; codex login`;
    return { id, name, login, service: record.service, provider: record.provider || id, logo: logoFor(record.service, local && listed[0]?.name, name, id)?.key || '', home: local || near, own, link: !!(service || (!own && p.keys)), broken: !!broken, on, word, tone, next: login && at.state === 'login' ? 'Run the command below in PowerShell, then press Check now.' : next, checked: on && at.state !== 'checking' && at.at || 0, takesKey, key, keyInFile: !own && keyInFile(p), paid: takesKey && !near,
      url: own && !service ? record.url || '' : '', format: record.shape || '', main: (models.find(m => m.on && m.id === record.main) || models.find(m => m.on) || {}).id || '', share: record.share || 0, models, chats: chats(id), call: own ? '@' + id : '' };
  }
  const status = () => {
    const list = [...Object.keys(builtIn), ...records.ids().filter(id => !Object.hasOwn(builtIn, id))].map(row);
    if (accounts) list.unshift({ id: 'claude', name: 'Claude', provider: 'claude', word: 'Desktop account', tone: 'good', on: true, models: [] });
    const offered = Object.entries(services).filter(([id]) => !Object.hasOwn(builtIn, id)).map(([id, { name, about }]) => ({ id, name, about, logo: logoFor(name)?.key || '', added: !!records.read(id) }));
    return { list, services: offered, logos: Object.fromEntries([...list, ...offered].filter(p => p.logo).map(p => [p.logo, logoFor(p.logo).uri])) };   // each picture once
  };
  // When it was checked changes all the time for a server on this PC, and alone is no news.
  const look = () => { const now = JSON.stringify(status(), (k, v) => k === 'checked' ? undefined : v); if (now !== last) { last = now; rev++; } };
  // The check goes on by itself, and the tab hears when it is done.
  const recheck = id => {
    if (!Object.hasOwn(providers, id)) return;
    states.set(id, { state: 'checking', at: Date.now() });
    return check(id).catch(() => states.set(id, { state: 'down', at: Date.now() })).then(() => { build(); show(); look(); });
  };
  const names = but => [...Object.keys(builtIn), ...records.ids()].filter(id => id !== but).flatMap(id => { const r = row(id); return [r.name, (builtIn[id] || {}).name || r.name]; }).concat('Claude', 'Anthropic').map(n => n.toLowerCase());
  const nameFor = (typed, but) => {
    const name = String(typed || '').trim();
    if (!name) throw oops('name', 'Give it a name.');
    if (names(but).includes(name.toLowerCase())) throw oops('name', 'There is one with this name already. Choose another.');
    return name;
  };
  const owned = id => { const r = records.read(id); if (!r || Object.hasOwn(builtIn, id)) throw new Error('This provider is not there any more.'); return r; };
  const some = id => { if (!Object.hasOwn(builtIn, id)) owned(id); return records.read(id) || {}; };

  const saved = () => [...Object.values(builtIn).map(p => p.list).filter(Boolean), ...records.ids().map(id => records.read(id)?.url).filter(Boolean)];
  const already = url => saved().some(a => engines.sameAddress(a.replace(/\/models$/, ''), url));
  let discoveries = [];
  const does = {
    async login({ id }) {
      await accounts.login(id);
      return { text: 'Finish signing in, then press Check now.' };
    },
    async makeLogin({ id }) {
      await accounts.login(id, true);
      return { text: '' };
    },
    async handLogin({ id, key }) {
      if (owned(id).provider !== 'claude') throw new Error('Only a further Claude account takes this.');
      if (key) { try { await logins.set(id, key); } catch (e) { throw oops('handed', e.message); } } else keys.drop(id);
      show();
      return { text: key ? 'On from the next start of each chat.' : 'Off. The login is deleted.' };
    },
    async discover() {
      discoveries = await engines.look('chat', saved().map(a => a.replace(/\/models$/, '')), probe);
      return { engines: discoveries, known: engines.engines.filter(r => r.format === 'chat').map(({ name, about }) => ({ name, about })) };
    },
    discoverSite({ name }) {
      const row = engines.engines.find(r => r.name === name && r.format === 'chat');
      if (row) browse(row.site);
    },
    addEngine({ url }) {
      const row = discoveries.find(r => r.address === url);
      if (!row || already(url)) throw new Error('That engine is already added or was not found.');
      return does.add({ name: row.name, url }, row.items);
    },
    async add({ service, url, name, key, format, model, another, folder }, discovered) {
      const taken = id => RESERVED.includes(id) || [services, builtIn, known.providers()].some(all => Object.hasOwn(all, id)) || records.ids().includes(id);
      let account, provider;
      if (another === 'claude' || (another && some(another).provider === 'claude')) {
        name = nameFor(name);
        const id = accounts.add(name);
        build(); await recheck(id);
        return { id, text: `${name} is added.` };
      }
      if (another) {
        const base = some(another);
        provider = base.provider || another;
        service = base.service || (provider === 'deepseek' ? provider : undefined);
        for (let n = 2; !account || taken(account); n++) account = provider.slice(0, 24) + '-' + n;
        name = nameFor(name);
        if (provider === 'codex') {
          if (!folder?.trim()) throw oops('folder', 'Give the full path to a separate folder.');
          const fs = require('fs'), path = require('path');
          const canonical = p => (fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p)).toLowerCase();
          const homes = [process.env.CODEX_HOME || path.join(require('os').homedir(), '.codex')];
          for (const id of records.ids()) {
            const r = records.read(id);
            if (r?.provider === 'codex') homes.push(r.folder);
          }
          if (homes.some(p => canonical(p) === canonical(folder.trim()))) throw oops('folder', 'That Codex folder is already in use.');
          records.write(account, { provider, name, folder: folder.trim() });
          build(); await recheck(account);
          return { id: account, text: `${name} is added.` };
        }
      }
      const listed = Object.hasOwn(services, service || '') && services[service];
      if (listed && !account && (builtIn[service] || records.read(service))) throw oops('', `${listed.name} is there already.`);
      const record = listed ? { service } : { name: nameFor(name) };
      if (account) Object.assign(record, { provider, name });
      if (!listed) try { record.url = address(url || ''); } catch (e) { throw oops('url', e.message); }
      const place = [account, listed ? service : record.url].join(':'), label = record.name || listed.name;
      if (key) { try { held = { place, key: checked(key) }; } catch (e) { throw oops('key', e.message); } }
      if (held && held.place !== place) held = null;
      if (!held && (listed || !isNear(record.url))) throw oops('key', 'Type the key you got there.');
      if (format && !SHAPES.includes(format)) throw oops('format', 'Pick a format.');
      if (format) record.shape = format;
      const found = discovered ? { state: 'ready', api: record.url, shape: 'chat', models: discovered } : await test(record, held ? held.key : '');
      if (discovered) {
        record.discovered = true;
        record.seen = { api: found.api, shape: found.shape, models: found.models };
      }
      if (found.state === 'refused') { held = null; throw oops('key', `${label} doesn't take this key. Copy it again, all of it.`); }
      if (found.state === 'key') throw oops('key', `${label} answers only with a key.`);
      if (found.state === 'down') throw oops(listed ? '' : 'url', listed ? `${label} doesn't answer. Check your internet and try again. Your key is kept until you leave this page.` : 'Nobody answers at this address. Is it right, and is the server running?');
      if (found.state === 'nolist') {
        if (listed) throw oops('', `${label} answered in a way Venclave doesn't know. Try again later.`);
        if (!format) return { ask: 'format' };
        if (!String(model || '').trim()) throw oops('model', 'Type the name of one model, as the service writes it.');
        record.models = [{ id: String(model).trim() }];
      } else if (!found.models.length && !listed && String(model || '').trim()) record.models = [{ id: String(model).trim() }];
      let id = account || service;
      if (!account && !listed) for (let n = 2, base = id = slug(record.name); taken(id); n++) id = `${base}-${n}`;
      if (held && !discovered) await keys.set(id, held.key, bound(record));
      try { records.write(id, { ...record, enabled: true }); } catch (e) { keys.drop(id); throw e; }
      held = null;
      states.delete(id);
      build();
      if (discovered) { states.set(id, { state: 'ready', at: Date.now() }); show(); }
      else await recheck(id);
      return { id, text: `${label} is added.` };
    },
    async set({ id, field, value }) {
      const now = some(id);
      if (now.broken) throw new Error('Its file can\'t be read, so nothing was changed.');
      let text = 'Saved', again = false;
      if (field === 'enabled') { records.write(id, { enabled: !!value }); again = !!value; text = value ? 'It is on.' : 'It is off.'; }
      else if (field === 'name') { owned(id); records.write(id, { name: nameFor(value, id) }); }
      else if (field === 'main') { owned(id); records.write(id, { main: String(value) }); }
      else if (field === 'share') { owned(id); records.write(id, { share: Number(value) }); }
      else if (field === 'format') { owned(id); records.write(id, { shape: value || undefined }); again = true; }
      else if (field === 'url') {
        if (owned(id).service || now.folder) throw new Error('This address is fixed.');
        let url;
        try { url = address(value); } catch (e) { throw oops('url', e.message); }
        if (url === now.url) return { text };
        const had = keys.get(id, bound(now), true);
        keys.drop(id);   // before the address: the key must never get to the new one, in no version
        try { records.write(id, { url, seen: undefined, discovered: undefined, shape: undefined, hidden: undefined, main: undefined }); }
        catch (e) { if (had) await keys.set(id, had, bound(now)); throw e; }
        again = true;
        if (had) text = 'Saved. The old key was deleted, so it can\'t get to the new address. Type the key for this one.';
      } else throw new Error('This can\'t be changed.');
      build(); show();
      if (again) recheck(id);
      return { text };
    },
    async key({ id, key }) {
      const record = some(id);
      if (record.folder || Object.hasOwn(builtIn, id) && !builtIn[id].key) throw new Error('This one takes no key.');
      if (key) { try { await keys.set(id, key, Object.hasOwn(builtIn, id) ? binding(id, builtIn[id].url) : bound(record)); } catch (e) { throw oops('key', e.message); } } else keys.drop(id);
      states.delete(id);
      build(); show();
      recheck(id);
      return { text: key ? 'Saved' : 'The key is deleted.' };
    },
    // Without a model: all of them.
    models({ id, model, on }) {
      const all = row(id).models.map(m => m.id), now = new Set(some(id).hidden);
      for (const m of model === undefined ? all : all.filter(m => m === model)) if (on) now.delete(m); else now.add(m);
      records.write(id, { hidden: [...now] });
      build(); show();
      return { text: '' };
    },
    addModel({ id, model }) {
      const now = owned(id), real = String(model || '').trim();
      if (!real) throw oops('model', 'Type the name of the model, as the service writes it.');
      if (row(id).models.some(m => m.id === real)) throw oops('model', 'It is in the list already.');
      records.write(id, { models: [...(now.models || []), { id: real }] });
      build(); show();
      return { text: `${real} is added.` };
    },
    dropModel({ id, model }) {
      records.write(id, { models: (owned(id).models || []).filter(m => m.id !== model) });
      build(); show();
      return { text: `${model} is removed.` };
    },
    remove({ id }) {
      const { name, broken } = row(id), own = !Object.hasOwn(builtIn, id);
      if (!own && !broken) throw new Error('This one comes with Venclave. You can switch it off.');
      if (own) keys.drop(id);
      records.remove(id);
      states.delete(id);
      build(); show();
      if (!own) recheck(id);
      return { gone: true, text: own ? `${name} is removed.` : `${name} is as it came.` };
    },
    async check({ id }) { await Promise.all((id ? [id] : Object.keys(providers)).map(recheck)); return { text: 'Checked' }; },
    page({ id }) { const s = services[records.read(id)?.service || id] || builtIn[id] || {}; if (s.keys) browse(s.keys); return { text: '' }; },
    forget() { held = null; return { text: '' }; },
  };

  // One change after the other, on top of the newest state. A check changes nothing and holds up nobody.
  function run(cmd) {
    const work = async () => {
      try {
        if (cmd.id === 'claude' || !Object.hasOwn(does, cmd.what)) throw new Error('This can\'t be done.');
        return { ok: true, ...await does[cmd.what](cmd) };
      } catch (e) { return { ok: false, field: e.field || '', error: e.code ? `That could not be saved (${e.code}).` : e.message }; } finally { look(); }
    };
    return cmd.what === 'check' ? work() : (line = line.then(work));
  }

  return { run, look, status: () => { look(); return { ...status(), rev }; }, rev: () => rev };
};
