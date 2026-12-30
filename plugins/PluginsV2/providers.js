// The Providers tab: a list with how each one is, a page for one of them, and two steps to add one. It only shows what the
// Providers plugin says (tab.js there) and sends what is done. A key is sent once: it is never in a draft, and never comes back.
var VenclaveProviders = (function () {

  var CSS = `
    #venclave .v-list.v-providers{display:block;padding-top:4px}
    #venclave .v-lead{margin:-6px 2px 14px;font-size:13px;color:var(--v-dim);max-width:76ch}
    #venclave .v-open{flex:1;min-width:0;display:flex!important;align-items:center;gap:12px;text-align:left}
    #venclave .v-open>span:last-child{min-width:0}
    #venclave .v-open b{display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px;overflow-wrap:anywhere}
    #venclave .v-letter{flex:none;width:32px;height:32px;display:grid;place-items:center;border-radius:9px;background:var(--v-hover);font-weight:600;transition:background .14s,color .14s}
    #venclave .v-letter.v-lit{background:var(--v-accent);color:${typeof inkOn === 'function' ? inkOn('var(--v-accent)') : '#fff'}}
    #venclave .v-letter i{width:18px;height:18px;background:currentColor;mask:var(--v-logo) center/contain no-repeat}
    #venclave .v-paid{padding:0 6px;border-radius:5px;background:var(--v-hover);font-size:11px;line-height:17px;font-weight:500;color:var(--v-dim)}
    #venclave .v-how{display:block;font-size:13px;color:var(--v-dim);overflow-wrap:anywhere}
    #venclave .v-how::before{content:"";display:inline-block;width:7px;height:7px;margin:0 7px 1px 0;border-radius:50%;background:var(--v-dim)}
    #venclave .v-how[data-tone=good]::before{background:#2f9e5b}
    #venclave .v-how[data-tone=step]::before{background:#d08a1d}
    #venclave .v-how[data-tone=bad]::before{background:var(--v-bad)}
    #venclave .v-how[data-tone=off]::before{background:none;box-shadow:inset 0 0 0 1.5px var(--v-dim)}
    #venclave .v-tip{margin:0 0 12px;padding:11px 14px;border-radius:10px;font-size:13px;background:color-mix(in srgb,#d08a1d 14%,transparent);overflow-wrap:anywhere}
    #venclave .v-tip[data-tone=bad]{background:color-mix(in srgb,var(--v-bad) 14%,transparent)}
    #venclave .v-ask{margin:16px 0 0;padding:14px 16px;border-radius:12px;box-shadow:inset 0 0 0 1px var(--v-bad)}
    #venclave .v-ask p{margin:0 0 12px;font-size:13px;overflow-wrap:anywhere}
    #venclave .v-ends{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px}
    #venclave .v-small:disabled{opacity:.5}
    #venclave .v-small.v-danger{color:var(--v-bad)}
    #venclave .v-providers .v-line small{line-height:18px;margin-top:1px;max-width:56ch}
    #venclave .v-line>.v-hold{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:4px;width:310px;max-width:100%}
    #venclave .v-hold>div:first-child{display:flex;gap:8px;width:100%}
    #venclave .v-hold:not(:has(input,select))>div{width:100%;justify-content:flex-end;text-align:right}
    #venclave .v-hold .v-small{height:32px}
    #venclave .v-providers .v-hold input,#venclave .v-providers .v-hold select{flex:1;min-width:0;width:100%;height:32px;padding:0 10px;border:0;border-radius:8px;background:var(--v-hover);color:inherit;font:inherit;font-size:13px}
    #venclave .v-providers .v-hold input[type=number]{flex:none;width:80px}
    #venclave .v-providers input::placeholder{color:var(--v-dim)}
    #venclave .v-hold input[aria-invalid=true]{box-shadow:inset 0 0 0 1.5px var(--v-bad)}
    #venclave .v-mark2{align-self:stretch;font-size:12px;line-height:16px;color:var(--v-dim)}
    #venclave .v-mark2.v-bad{color:var(--v-bad)}
    #venclave .v-find{width:180px;height:28px;padding:0 10px;border:0;border-radius:8px;background:var(--v-hover);font-size:13px!important}
    #venclave .v-tile{display:grid!important;grid-template-columns:32px 1fr;align-content:start;gap:2px 12px;min-width:0;padding:13px 14px!important;border-radius:12px;background:var(--cds-fill-card,#ffffff08)!important;box-shadow:inset 0 0 0 1px var(--v-line);text-align:left}
    #venclave .v-tile>.v-letter{grid-row:1/3}
    #venclave .v-tile:hover:not(:disabled){background:var(--v-hover)!important}
    #venclave .v-tile:disabled{opacity:.55}
    #venclave .v-tile small{font-size:13px;line-height:18px;color:var(--v-dim)}
    #venclave .v-model{padding:8px 16px!important}
    #venclave .v-model b{font-weight:400!important;overflow-wrap:anywhere}
    #venclave .v-more{padding:10px 16px;border-top:1px solid var(--v-line);font-size:13px;color:var(--v-dim)}
    #venclave .v-heard{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    @media (max-width:700px){#venclave .v-line>.v-hold{width:100%}#venclave .v-providers .v-line:has(.v-hold)>div:first-child{flex-basis:100%}#venclave .v-providers .v-part{flex-wrap:wrap}#venclave .v-providers .v-part h3{flex-basis:100%}#venclave .v-providers .v-line:not(:has(.v-hold)){flex-wrap:nowrap}}
  `;

  var MOST = 60;   // rows of models at a time, the rest is found by typing
  var status = null, kit = null, count = 0, view = 0;   // view: a number for each page that was opened
  var page = 'list';      // 'list', 'pick', 'form', or 'one'
  var id = '';            // the one that is open, or the service that is being added; '' there is the user's own
  var waits = {};         // number of a command -> { control, value } until its answer
  var marks = {};         // control -> { text, bad }, what came of it
  var fields = {};        // control -> { input, saved }: a redraw puts the same field back, with what is typed in it
  var discoveries, knownEngines, another;
  var sure = false, handing = false, find = '', kept = false, askFormat = false, focus = '';

  function reset(to, which) {
    if (page === 'form') kit && kit.push({ type: 'provider', what: 'forget' });
    another = null; view++;
    page = to || 'list'; id = which || ''; marks = {}; fields = {}; sure = false; handing = false; find = ''; kept = false; askFormat = false;
  }
  function go(to, which, on) { reset(to, which); focus = on; kit.top(); kit.redraw(); }
  function send(what, control, more, value) {
    var command = Object.assign({ type: 'provider', what: what, n: ++count }, more);
    waits[count] = { what: what, control: control, value: value, view: view };
    delete marks[control];
    delete marks.top;
    kit.push(command);
    kit.redraw();
  }
  function waiting(control) { return Object.keys(waits).map(function (n) { return waits[n]; }).filter(function (w) { return w.control === control && w.view === view; })[0]; }

  // What the plugin says, and with `answer` what came of a command.
  function take(now, answer) {
    status = now;
    var w = answer && waits[answer.n];
    if (now.off) waits = {};
    if (!w) return;
    delete waits[answer.n];
    var said = answer.error || answer.text || '';
    if (said && kit) kit.say(said);
    // Its page was left: what came of it is said in the list, and never in another form.
    if (w.view !== view) { if (w.what === 'add' && answer.ok && page === 'list') marks.top = { text: said }; return; }
    if (w.what === 'discover' && answer.ok) { discoveries = answer.engines; knownEngines = answer.known; return; }
    if (w.what === 'addEngine' && answer.ok) { discoveries = discoveries.filter(r => r.address !== w.value); }
    if (w.what === 'add') {
      if (answer.ok && answer.id) { view++; page = 'one'; id = answer.id; marks = { top: { text: answer.text } }; fields = {}; kept = false; askFormat = false; focus = 'back'; return; }
      // The key was taken out of its field when it was sent. The plugin has it for the next try, unless it was wrong.
      kept = answer.field !== 'key' && (kept || w.value);
      if (answer.ask === 'format') { askFormat = true; focus = 'add format'; marks['add top'] = { text: 'It answers, but gives no list of its models. Say how it talks, and name one model.', plain: true }; } else {
        marks[answer.field ? 'add ' + answer.field : 'add top'] = { text: said, bad: true };
        if (answer.field) focus = 'add ' + answer.field;
      }
      return;
    }
    if (answer.gone && !now.list.some(function (p) { return p.id === id; })) { reset('list'); focus = 'add'; marks = { top: { text: said } }; return; }
    var f = fields[w.control];
    if (f && answer.ok) { f.saved = null; if (/^(add model|key)$/.test(w.control)) f.input.value = ''; }
    if (answer.ok && w.control === 'url') delete fields.key;
    if (said && w.control) marks[w.control] = { text: said, bad: !answer.ok };
    if (answer.gone) sure = false;
  }

  function button(text, control, run, icon) {
    var b = kit.el('button', 'v-small', text);
    if (icon) b.insertBefore(kit.icon(icon, 14), b.firstChild);
    b.setAttribute('data-control', control);
    b.addEventListener('click', run);
    return b;
  }
  function part(list, title, buttons) {
    var p = kit.el('div', 'v-part');
    p.appendChild(kit.el('h3', '', title));
    (buttons || []).forEach(function (b) { p.appendChild(b); });
    list.appendChild(p);
  }
  function toggle(on, control, label, run) {
    var b = kit.el('button', 'v-switch'), w = waiting(control);
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(w ? w.value : on));
    b.setAttribute('aria-label', label);
    b.setAttribute('data-control', control);
    b.disabled = !!w;
    b.addEventListener('click', function () { run(!on); });
    return b;
  }
  function line(rows, title, about, control, inputs) {
    var row = kit.el('div', 'v-line'), words = kit.el('div'), hold = kit.el('div', 'v-hold'), first = kit.el('div'), m = marks[control], w = waiting(control);
    words.appendChild(kit.el('b', '', title));
    if (about) words.appendChild(kit.el('small', '', about));
    inputs.forEach(function (i) { first.appendChild(i); });
    hold.appendChild(first);
    var input = inputs[0];
    input.setAttribute('aria-label', title);
    input.setAttribute('aria-invalid', String(!!(m && m.bad)));
    if (w || m) {
      var mark = kit.el('div', 'v-mark2' + (!w && m.bad ? ' v-bad' : ''), w ? 'Saving' : m.bad ? m.text : '\u2713 ' + m.text);
      mark.id = 'v-mark-' + control.replace(/\W/g, '-');
      input.setAttribute('aria-describedby', mark.id);
      hold.appendChild(mark);
    } else input.removeAttribute('aria-describedby');
    row.appendChild(words);
    row.appendChild(hold);
    rows.appendChild(row);
  }
  // A field that saves when it is left, or with Enter. `save` is left out in a form with a button.
  function field(control, value, more, save) {
    var f = fields[control];
    if (!f) {
      f = fields[control] = { input: kit.el('input'), saved: value };
      f.input.type = 'text';
      f.input.value = value;
      f.input.spellcheck = false;
      f.input.autocomplete = 'off';
      f.input.setAttribute('data-control', control);
      var commit = function (again) {
        if (kit.redrawing() || !f.save || f.input.value === f.saved || waiting(control) || !again && f.input.value === f.tried) return;
        f.tried = f.input.value;
        // Later: the focus is still on its way to the next one.
        setTimeout(function () { if (fields[control] === f) f.save(f.tried); }, 0);
      };
      f.input.addEventListener('blur', function () { commit(false); });
      f.input.venEnter = function () { if (f.enter) f.enter(); else commit(true); };
    } else if (f.saved === null || f.input.value === f.saved) { f.input.value = f.saved = value; f.tried = undefined; }
    f.save = save;
    Object.assign(f.input, more);
    return f.input;
  }
  // The key leaves its field as soon as it is on its way.
  function keyField(control, more, save) {
    return field(control, '', Object.assign({ type: 'password', autocomplete: 'new-password' }, more), save && function (key) {
      var f = fields[control];
      f.input.value = f.saved = ''; f.tried = undefined;
      if (key.trim()) save(key);
    });
  }
  function choice(control, value, options, run) {
    var s = kit.el('select');
    options.forEach(function (o) { var item = kit.el('option', '', o[1]); item.value = o[0]; s.appendChild(item); });
    s.value = value;
    s.setAttribute('data-control', control);
    s.addEventListener('change', function () { run(s.value); });
    return s;
  }
  function how(p) {
    var many = p.models.filter(function (m) { return m.on; }).length, all = p.models.length;
    var text = [p.word].concat(p.tone === 'good' && all ? [many === all ? all + (all === 1 ? ' model' : ' models') : many + ' of ' + all + ' models'] : [], p.checked && !/^(Key needed|Not signed in)$/.test(p.word) ? ['checked ' + kit.when(p.checked)] : []);
    var h = kit.el('span', 'v-how', text.join(' \u00b7 '));
    h.setAttribute('data-tone', p.tone);
    return h;
  }
  function note(list, mark, control) {
    if (!mark) return;
    var n = kit.el('div', 'v-tip', (mark.bad || mark.plain ? '' : '\u2713 ') + mark.text);
    if (mark.bad) n.setAttribute('data-tone', 'bad'); else n.style.background = 'var(--v-hover)';
    n.setAttribute('data-note', control);
    list.appendChild(n);
  }
  function chats(n) { return n === 1 ? '1 chat uses' : n + ' chats use'; }

  // Its logo, a house for a server on this PC or in the network, or its first letter, on the theme's colour: white or black, whichever can be seen on that.
  function face(p, on) {
    var uri = p.logo && status.logos && status.logos[p.logo], f = kit.el('span', 'v-letter' + (on ? ' v-lit' : ''), uri || p.home ? '' : p.name.charAt(0).toUpperCase());
    f.setAttribute('aria-hidden', 'true');
    if (uri) { var logo = kit.el('i'); logo.style.setProperty('--v-logo', 'url("' + uri + '")'); f.appendChild(logo); }
    else if (p.home) f.appendChild(kit.icon('house', 18));
    return f;
  }

  function drawList(list) {
    var check = button(waiting('check') ? 'Checking' : 'Check now', 'check', function () { send('check', 'check', {}); }, 'reload');
    check.disabled = !!waiting('check');
    var add = button('Add provider', 'add', function () { go('pick', '', 'back'); }, 'plus');
    add.classList.add('v-main');
    var discover = button(waiting('discover') ? 'Looking…' : 'Find running engines', 'discover', function () { send('discover', 'discover', {}); });
    discover.disabled = !!waiting('discover');
    part(list, 'Providers', [check, add, discover]);
    if (discoveries) {
      if (!discoveries.length) {
        list.appendChild(kit.el('p', 'v-lead', 'No engine is running.'));
        list.appendChild(button('Add by address', 'engine address', function () { go('form', '', 'back'); }));
        var details = kit.el('details');
        details.appendChild(kit.el('summary', '', 'Known engines'));
        knownEngines.forEach(function (r) {
          var line = kit.el('p');
          line.appendChild(button(r.name, 'engine site ' + r.name, function () { kit.push({ type: 'provider', what: 'discoverSite', name: r.name }); }));
          line.appendChild(kit.el('span', '', ' ' + r.about)); details.appendChild(line);
        });
        list.appendChild(details);
      }
      discoveries.forEach(function (r) {
        var control = 'engine ' + r.name, line = kit.el('p');
        line.appendChild(kit.el('span', '', r.name + ': ' + r.items.map(function (m) { return m.name || m.id; }).join(', ') + ' '));
        var save = button('Add', control, function () { send('addEngine', control, { url: r.address }, r.address); });
        save.disabled = !!waiting(control); line.appendChild(save); list.appendChild(line);
        note(list, marks[control], control);
      });
    }
    list.appendChild(kit.el('p', 'v-lead', 'Other AIs for your chats. Those that are ready are in Claude\u2019s model menu.'));
    note(list, marks.top, 'top');
    var rows = kit.el('div', 'v-rows');
    status.list.forEach(function (p) {
      var row = kit.el('div', 'v-line'), open = kit.el('button', 'v-open'), words = kit.el('span'), name = kit.el('b', '', p.name);
      var letter = face(p, p.on);
      if (p.paid) name.appendChild(kit.el('span', 'v-paid', 'Costs money'));
      words.appendChild(name);
      words.appendChild(how(p));
      open.appendChild(letter);
      open.appendChild(words);
      open.setAttribute('data-control', 'open ' + p.id);
      open.title = 'Settings of ' + p.name;
      open.addEventListener('click', function () { go('one', p.id, 'back'); });
      row.appendChild(open);
      row.setAttribute('data-provider', p.id);
      if (!p.broken && p.id !== 'claude') row.appendChild(toggle(p.on, 'on ' + p.id, p.name, function (on) { send('set', 'on ' + p.id, { id: p.id, field: 'enabled', value: on }, on); }));
      var further = kit.iconButton('next', 'Settings of ' + p.name, function () { go('one', p.id, 'back'); });
      further.tabIndex = -1;   // the row itself is there for the keys
      row.appendChild(further);
      rows.appendChild(row);
    });
    list.appendChild(rows);
  }

  var FORMATS = [['chat', 'OpenAI chat (most services)'], ['responses', 'OpenAI Responses'], ['messages', 'Claude (Anthropic)']];
  var WHAT = 'An API key is a long password that a service gives you, so that Venclave can use it for you.';

  function drawPick(list) {
    part(list, 'Add a provider', [button('Back', 'back', function () { go('list', '', 'add'); }, 'back')]);
    list.appendChild(kit.el('p', 'v-lead', 'These services cost money: you make an account there and pay them for what you use. What you write in a chat with one goes to that service.'));
    var grid = kit.el('div', 'v-grid');
    var tile = function (name, about, control, run, logo) {
      var t = kit.el('button', 'v-tile');
      t.appendChild(face({ name: logo ? name : '+', logo: logo }, true));
      t.appendChild(kit.el('b', '', name));
      t.appendChild(kit.el('small', '', about));
      t.setAttribute('data-control', control);
      t.addEventListener('click', run);
      grid.appendChild(t);
      return t;
    };
    status.services.forEach(function (s) { tile(s.name, s.added ? 'Added' : s.about, 'pick ' + s.id, function () { go('form', s.id, 'add key'); }, s.logo).disabled = s.added; });
    tile('Your own', 'Another service, or a server at home. You need its address.', 'pick own', function () { go('form', '', 'add name'); });
    list.appendChild(grid);
  }

  function drawForm(list) {
    var s = status.services.filter(function (x) { return x.id === id; })[0], busy = waiting('add');
    var codex = another && another.provider === 'codex', claude = another && another.provider === 'claude';
    var submit = function () {
      if (waiting('add')) return;
      var of = function (name) { return fields['add ' + name] ? fields['add ' + name].input.value : undefined; };
      var key = of('key');
      if (!codex && !claude) fields['add key'].input.value = '';
      marks = {};
      send('add', 'add', { another: another && another.id, folder: of('folder'), service: id || undefined, name: of('name'), url: of('url'), key: key || undefined, format: askFormat ? format.value : undefined, model: of('model') }, !!key);
    };
    var add = button(codex || claude ? 'Add' : busy ? 'Testing' : 'Test and add', 'send', submit), format;
    add.classList.add('v-main');
    add.disabled = !!busy;
    part(list, another ? 'Add another account' : s ? 'Add ' + s.name : 'Add your own', [button('Back', 'back', function () { go('pick', '', 'back'); }, 'back')]);
    list.appendChild(kit.el('p', 'v-lead', claude ? 'Give this Claude account a name. Sign in with Claude Code after adding it.' : codex ? 'Choose a separate Codex folder. Sign in with Codex after adding it.' : s ? WHAT + ' Make one at ' + s.name + ', copy it and put it in here.' : WHAT + ' You find it, and the address, in the service\u2019s help pages under \u201cAPI\u201d. A server of your own often needs no key.'));
    note(list, marks['add top'], 'add top');
    var rows = kit.el('div', 'v-rows');
    if (!s || another) {
      line(rows, 'Name', 'As you want to see it in the model menu.', 'add name', [field('add name', '', { maxLength: 40, placeholder: 'My service' })]);
    }
    if (codex) line(rows, 'Codex folder', 'Full path', 'add folder', [field('add folder', '', {})]);
    else if (!claude && !s && !(another && another.provider === 'deepseek')) {
      line(rows, 'Address', 'Where its API is. Venclave finds out the rest.', 'add url', [field('add url', '', { placeholder: 'https://api.example.com/v1' })]);
    }
    if (!codex && !claude) {
    var key = [keyField('add key', { placeholder: kept ? 'Typed. It is kept for this try.' : 'Paste the key' })];
    if (s) key.push(button('Get a key', 'keys page', function () { send('page', '', { id: s.id }); }));
    line(rows, 'API key', 'It stays in a file on this PC that only you can open.', 'add key', key);
    }
    if (askFormat) {
      format = choice('add format', format_, FORMATS, function (v) { format_ = v; });
      line(rows, 'How it talks', 'The service\u2019s help says with which API it is compatible.', 'add format', [format]);
      line(rows, 'Model', 'Its name, as the service writes it. You can add more later.', 'add model', [field('add model', '', { placeholder: 'model-name' })]);
    }
    ['name', 'url', 'key', 'model', 'folder'].forEach(function (n) { if (fields['add ' + n]) { fields['add ' + n].enter = submit; fields['add ' + n].input.disabled = !!busy; } });
    list.appendChild(rows);
    var foot = kit.el('div', 'v-ends');
    foot.style.marginTop = '14px';
    var test = kit.el('small', 'v-mark2', busy ? 'Asking it for its models.' : 'The test only asks for the list of models. That costs nothing.');
    test.style.cssText = 'align-self:center;flex:1';
    if (!codex && !claude) foot.appendChild(test);
    foot.appendChild(add);
    list.appendChild(foot);
  }
  var format_ = 'chat';

  function drawModels(list, p) {
    var on = p.models.filter(function (m) { return m.on; }).length, words = find.trim().toLowerCase(), buttons = [];
    if (p.models.length > 12) {
      var search = field('find', '', { placeholder: 'Find a model', className: 'v-find' });
      search.setAttribute('aria-label', 'Find a model');
      if (!search.oninput) search.oninput = function () { find = search.value; kit.redraw(); };
      buttons.push(search);
    }
    if (p.models.length > 1) buttons.push(button(on ? 'Hide all' : 'Show all', 'all models', function () { send('models', 'all models', { id: p.id, on: !on }); }));
    part(list, 'Models', buttons);
    list.appendChild(kit.el('p', 'v-lead', (p.models.length ? on + ' of ' + p.models.length + ' are in the model menu. ' : '') + 'A hidden one leaves the menu, chats that use it go on.'));
    var rows = kit.el('div', 'v-rows');
    var found = p.models.filter(function (m) { return (m.name + ' ' + m.id).toLowerCase().indexOf(words) >= 0; });
    found.slice(0, MOST).forEach(function (m) {
      var row = kit.el('div', 'v-line v-model'), name = kit.el('div'), control = 'model ' + m.id;
      name.appendChild(kit.el('b', '', m.name));
      if (m.name !== m.id) name.appendChild(kit.el('small', '', m.id));
      row.appendChild(name);
      if (m.hand) row.appendChild(button('Remove', 'drop ' + m.id, function () { send('dropModel', 'add model', { id: p.id, model: m.id }); }));
      row.appendChild(toggle(m.on, control, m.name, function (to) { send('models', control, { id: p.id, model: m.id, on: to }, to); }));
      rows.appendChild(row);
    });
    if (!found.length || found.length > MOST) rows.appendChild(kit.el('div', 'v-more', found.length ? 'The first ' + MOST + ' of ' + found.length + '. Type a part of the name above to find others.' : p.models.length ? 'No model has this in its name.' : 'None yet.'));
    list.appendChild(rows);
    if (!p.own || p.login) return;
    var hand = kit.el('div', 'v-rows');
    hand.style.marginTop = '10px';
    var add = function (model) { if (model.trim()) send('addModel', 'add model', { id: p.id, model: model }); };
    line(hand, 'Add a model by its name', 'For one that is not in the list.', 'add model', [field('add model', '', { placeholder: 'model-name' }), button('Add', 'add model now', function () { add(fields['add model'].input.value); })]);
    fields['add model'].enter = function () { add(fields['add model'].input.value); };
    list.appendChild(hand);
  }

  function drawOne(list, p) {
    var addAccount = button('Add another account', 'another', function () {
      reset('form', p.service); another = p; focus = 'add name'; kit.top(); kit.redraw();
    }, 'plus');
    addAccount.style.marginTop = '12px';
    if (p.id === 'claude') {
      part(list, 'Claude', [button('All providers', 'back', function () { go('list', '', 'open claude'); }, 'back')]);
      list.appendChild(addAccount);
      return;
    }
    var set = function (control, name, value) { send('set', control, { id: p.id, field: name, value: value }, value); };
    var check = button(p.word === 'Checking' || waiting('check') ? 'Checking' : 'Check now', 'check', function () { send('check', 'check', { id: p.id }); }, 'reload');
    check.disabled = !p.on || p.word === 'Checking' || !!waiting('check');
    part(list, p.name, [button('All providers', 'back', function () { go('list', '', 'open ' + p.id); }, 'back'), check].concat(p.broken ? [] : [toggle(p.on, 'on', p.name, function (on) { set('on', 'enabled', on); })]));
    // What is wrong with a key stands at the key alone, with what to do.
    var atKey = p.takesKey && /^Key /.test(p.word);
    if (!atKey) {
      var state = kit.el('p', 'v-lead');
      state.appendChild(how(p));
      list.appendChild(state);
    }
    note(list, marks.top, 'top');
    if (p.next && !atKey && p.provider !== 'claude') { var tip = kit.el('div', 'v-tip', p.next); tip.setAttribute('data-tone', p.tone === 'bad' ? 'bad' : 'step'); if (p.tone === 'off') tip.style.background = 'var(--v-hover)'; list.appendChild(tip); }
    if (!p.on && !p.broken && p.chats) list.appendChild(kit.el('div', 'v-tip', chats(p.chats) + ' it. While it is off they can be read, but not go on.'));

    if (!p.broken) {
      var rows = kit.el('div', 'v-rows');
      var keyRow = function () {
        if (!p.takesKey) return;
        if (atKey && (!marks.key || marks.key.state || !marks.key.bad)) marks.key = { text: p.next, bad: true, state: true };
        if (!atKey && marks.key && marks.key.state) delete marks.key;
        var key = [keyField('key', { placeholder: p.keyInFile && !atKey ? 'From your key file. Type to replace' : p.key && !atKey ? 'Saved. Type to replace' : 'Paste the key' }, function (v) { send('key', 'key', { id: p.id, key: v }); })];
        if (p.link && (!p.key || p.word === 'Key refused')) key.push(button('Get a key', 'keys page', function () { send('page', '', { id: p.id }); }));
        else if (p.key && !p.keyInFile) key.push(button('Delete', 'key delete', function () { send('key', 'key', { id: p.id, key: '' }); }));
        line(rows, 'API key', p.keyInFile && atKey ? 'The one now is from your key file. One you paste here is used instead.' : p.paid ? 'You pay ' + p.name + ' for what you use with it.' : 'Only if your server asks for one.', 'key', key);
      };
      if (atKey) keyRow();
      if (p.provider === 'claude' && p.on) line(rows, 'Account', p.next, 'login', [button(p.tone === 'good' ? 'Sign in again' : 'Sign in', 'login', function () { send('login', 'top', { id: p.id }); })]);
      if (p.own) line(rows, 'Name', p.provider === 'claude' ? 'In the model menu.' : 'You can also write ' + p.call + ' at the start of a message, and only it reads that.', 'name', [field('name', p.name, { maxLength: 40 }, function (v) { set('name', 'name', v); })]);
      if (p.url) line(rows, 'Address', 'With a new address the saved key is deleted, so it can\u2019t get there.', 'url', [field('url', p.url, {}, function (v) { set('url', 'url', v); })]);
      if (!atKey) keyRow();
      if (p.provider === 'claude' && p.on) {
        var steps = handing && !p.handed, hand = function () {
          var login = fields.handed.input.value;
          fields.handed.input.value = '';
          if (login.trim()) send('handLogin', 'handed', { id: p.id, key: login }); else { handing = false; focus = 'handed make'; delete marks.handed; kit.redraw(); }
        };
        line(rows, 'Keep its chats on my phone', steps ? 'Sign in to ' + p.name + ' in the window that opened, and paste the long line it shows. It pays for these chats, and Venclave can\u2019t check whose it is.'
          : p.handed ? 'They show under the account this app is signed in to.' : 'They show under the account this app is signed in to. Venclave keeps a login for ' + p.name + ', encrypted on this PC.', 'handed',
        steps ? [keyField('handed', { placeholder: 'Paste the long line' }), button('Save', 'handed save', hand)]
          : [p.handed ? button('Turn off', 'handed delete', function () { handing = false; focus = 'handed make'; send('handLogin', 'handed', { id: p.id, key: '' }); })
            : button('Set up', 'handed make', function () { handing = true; focus = 'handed'; send('makeLogin', 'handed', { id: p.id }); })]);
        if (steps) fields.handed.enter = hand;
      }
      if (p.format) line(rows, 'How it talks', '', 'format', [choice('format', p.format, FORMATS, function (v) { set('format', 'format', v); })]);
      var shown = p.models.filter(function (m) { return m.on; });
      if (p.own && !p.login && shown.length) {
        line(rows, 'Main model', 'Answers ' + p.call + ' and does the jobs Claude gives it.', 'main', [choice('main', p.main, shown.map(function (m) { return [m.id, m.name]; }), function (v) { set('main', 'main', v); })]);
        line(rows, 'Share of side jobs', 'With the SmartRouter plugin, Claude can use it without asking you. 0 is never, 100 is often.' + (p.paid ? ' Each use costs money.' : ''), 'share', [field('share', String(p.share), { type: 'number', min: 0, max: 100, step: 1 }, function (v) {
          if (/^\d+$/.test(v.trim()) && Number(v) <= 100) set('share', 'share', Number(v)); else { marks.share = { text: 'A whole number from 0 to 100.', bad: true }; kit.redraw(); }
        })]);
      }
      if (rows.children.length) list.appendChild(rows);
      if (p.login) list.appendChild(kit.el('p', 'v-tip', p.login));
      if (p.provider !== 'claude' && (p.on || p.models.length)) drawModels(list, p);
      list.appendChild(addAccount);
    }

    if (!p.own && !p.broken) return;
    var verb = p.own ? 'Remove' : 'Reset';
    if (!sure) {
      var end = kit.el('div', 'v-ends'), remove = button(verb + ' ' + p.name, 'remove', function () { sure = true; focus = 'keep'; kit.redraw(); });
      remove.classList.add('v-danger');
      end.style.marginTop = '24px';
      end.appendChild(remove);
      list.appendChild(end);
      return;
    }
    var ask = kit.el('div', 'v-ask'), ends = kit.el('div', 'v-ends'), words = kit.el('p', '', (p.chats ? chats(p.chats) + ' ' + p.name + '. You can still read ' + (p.chats === 1 ? 'it' : 'them') + ', but to go on you have to pick another model there. ' : 'No chat uses it. ') + (p.provider === 'claude' || p.login ? 'Only the entry is removed. Its folder stays.' : p.own ? 'Its settings and its key are deleted from this PC. Your account there stays.' : 'Its settings here are deleted.'));
    var title = kit.el('b', '', verb + ' ' + p.name + '?');
    title.id = 'v-ask-title'; words.id = 'v-ask-words';
    ask.setAttribute('role', 'alertdialog');
    ask.setAttribute('aria-labelledby', title.id);
    ask.setAttribute('aria-describedby', words.id);
    var yes = button(waiting('remove') ? 'Removing' : verb, 'remove now', function () { send('remove', 'remove', { id: p.id }); });
    yes.classList.add('v-danger');
    yes.disabled = !!waiting('remove');
    ends.appendChild(button('Cancel', 'keep', function () { sure = false; focus = 'remove'; kit.redraw(); }));
    ends.appendChild(yes);
    [title, words, ends].forEach(function (n) { ask.appendChild(n); });
    list.appendChild(ask);
  }

  // kit: { el, icon, iconButton, push(command), redraw(), redrawing(), top(), when(time), say(text), turnOn(), off }
  function fill(list, given) {
    kit = given;
    if (!status || status.off) {
      var empty = kit.el('div', 'v-empty', !status ? 'Loading providers' : kit.off.busy ? 'Turning on Providers' : kit.off.error || 'With Providers you can use other AIs in your chats: Codex, DeepSeek, a model on this PC, or a service you have a key for.');
      if (status && !kit.off.busy) {
        var on = button('Turn on', 'turn on', kit.turnOn), hold = kit.el('div');
        on.classList.add('v-main');
        on.style.cssText = 'display:inline-flex;margin-top:14px';
        hold.appendChild(on);
        empty.appendChild(hold);
      }
      list.appendChild(empty);
    } else {
      var one = page === 'one' && status.list.filter(function (p) { return p.id === id; })[0];
      if (one) drawOne(list, one); else if (page === 'pick') drawPick(list); else if (page === 'form') drawForm(list); else drawList(list);
    }
    if (focus) {
      var at = focus;
      focus = '';
      setTimeout(function () {
        var n = Array.from(list.querySelectorAll('[data-control]')).filter(function (e) { return e.getAttribute('data-control') === at; })[0];
        if (n && !n.disabled) n.focus();
      }, 0);
    }
  }

  return { css: CSS, fill: fill, take: take, reset: function () { reset(); waits = {}; discoveries = knownEngines = undefined; } };
})();
