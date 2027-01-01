// The points for Claude's settings, its search window and its answers: each is told when it is gone, and not when its window
// or row is not there. node roomstest.js
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const edge = require('./edge'), settings = require('./settingspage');
const CORE = path.join(__dirname, '../plugins/_core/Claude');
const script = ['find.js', 'Page/settings.js', 'Page/search.js', 'Page/answers.js', 'Page/messagebox.js', 'Page/sources.js', 'Page/modelmenu.js', 'Page/slashmenu.js'].map(f => fs.readFileSync(path.join(CORE, f), 'utf8')).join('\n').replace('SURE = 5000', 'SURE = 700');
const POINTS = '[...SETTINGS_POINTS,SEARCH_WINDOW,SEARCH_FIELD,SEARCH_MODE,SEARCH_RESULTS,SEARCH_NATIVE,ANSWER_ROWS,ANSWER_AGES,ANSWER_STARTS,MESSAGE_BOX,SOURCES,MENTIONS,SLASH,MODEL_MENU,MODEL_DATA]';
const dialog = JSON.parse(fs.readFileSync(path.join(__dirname, 'searchdialog.json'), 'utf8'));

(async () => {
  const page = await edge(settings('dark'), { width: 900, height: 700 }), { ev, nap } = page;
  // What a look would tell: not found, though what proves it must be there is.
  const missing = () => ev(`${POINTS}.filter(p=>!findAll(p).length&&document.querySelector(p.when)).map(p=>p.name)`);
  const is = async (want, why) => assert.deepEqual(await missing(), want, why);
  // Each breakage on the good page alone.
  const broken = async (good, cases) => { for (const [change, want] of cases) { await good(); await ev(`{${change}}`); await is(want, change); } };
  const all = (sel, how) => `document.querySelectorAll('${sel}').forEach(e=>{${how}})`;
  try {
    await ev(`${script};0`);
    assert.deepEqual(await ev(`${POINTS}.filter(p=>p.tell).map(p=>p.name)`), [], 'these only write to the log');

    await is([], 'settings closed');
    const open = () => ev('Claude.close();0').then(() => nap(200))   // the old dialog goes a moment later
      .then(() => ev('Claude.narrow(false);Claude.open();0'));
    await open(); await is([], 'settings'); await ev('Claude.narrow(true);0'); await is([], 'settings in a narrow window');
    await broken(open, [
      [all('[data-testid=settings-nav-row]', `e.removeAttribute('data-testid')`), ['the list in settings']],
      [all('[data-settings-search]', `e.removeAttribute('data-settings-search')`), ['the search field in settings']],
      [all('[data-perf-region=settings_panel]', `e.removeAttribute('data-perf-region')`), ['the panel in settings']],
      [all('[data-testid=settings-top-row]', `e.removeAttribute('data-testid')`), ['the close button of settings']],
    ]);
    await ev('Claude.close();0'); await nap(400);

    const room = html => ev(`document.querySelector('#room')||document.body.insertAdjacentHTML('beforeend','<div id=room></div>');document.querySelector('#room').innerHTML=${JSON.stringify(html)};0`);
    await room('<form><input type=email><button>Continue</button></form>'); await is([], 'the login page');
    await room('<div role=dialog><h2>Delete?</h2><button>Delete</button></div>'); await is([], 'another dialog');
    const words = () => ev(`document.querySelector('#command-palette-input').value='cafe';0`);
    const search = async () => { await room(dialog.empty); };
    const typed = async () => { await room(dialog.empty); await words(); await ev(`document.querySelector('#command-palette-results').outerHTML=${JSON.stringify(dialog.typed)};0`); };
    await search(); await is([], 'an empty search');
    await typed(); await is([], 'a search with words');
    await search(); await words(); await ev(`document.querySelector('#command-palette-results').remove()`); await is([], 'nothing found');
    await search(); await ev(all('#command-palette-input', `e.removeAttribute('id')`)); await is([], 'the second way to the field');
    assert.equal(await ev('findAll(SEARCH_FIELD)[0].tagName'), 'TEXTAREA');
    await broken(search, [
      [all('[data-command-palette]', `e.removeAttribute('data-open')`), ['the search window']],
      [all('textarea', `e.outerHTML='<input id=command-palette-input>'`), ['the search field']],
      [all('[data-palette-tab]', `e.removeAttribute('data-palette-tab')`), ['the tabs of the search window']],
    ]);
    await broken(typed, [
      [all('#command-palette-results', `e.id='other'`), ['the search results']],
      [all('#command-palette-results [role=presentation]', `e.removeAttribute('role')`), ['the rows of the search results']],
    ]);

    const pane = inside => `<div class=dframe-pane>${inside}<div class=epitaxy-prompt data-session-id=x></div></div>`;
    const asked = '<div role=article><div data-epitaxy-entry=u><div data-testid=user-message-actions><button></button></div></div></div>';
    const start = '<div role=article><div data-epitaxy-entry=msg_1><div data-row-gap=own>Hello</div></div></div>';
    const actions = '<div data-testid=message-actions><button></button><time>now</time></div>';
    const answer = inside => `<div data-testid=assistant-message data-turn-key=a>${start}${inside}</div>`;
    const chat = () => room(pane(asked + answer(actions)));
    await room(pane('')); await is([], 'a new chat');
    await room(pane(asked)); await is([], 'a chat without answers');
    await room(pane(asked + answer('<div data-cds=TurnStatus data-state=busy></div>'))); await is([], 'the first answer still runs');
    await room(pane(asked + answer('<div data-testid=message-actions></div>'))); await is([], 'buttons not drawn yet');
    await room(pane(asked + answer('<div data-testid=message-actions data-deferred><button></button></div>'))); await is([], 'older buttons, drawn when the mouse is there');
    const tail = time => room(pane(`<div role=feed><div data-testid=transcript-tail-actions><div data-testid=message-actions><button></button>${time}</div></div>${asked + answer('')}</div>`));
    await tail('<time>now</time>'); await is([], 'the last buttons below all rows');
    await broken(() => tail('<time>now</time>'), [[all('time', 'e.remove()'), ['the time of an answer']]]);
    await chat(); await is([], 'an answered chat');
    await broken(chat, [
      [all('[data-testid=assistant-message]', `e.removeAttribute('data-turn-key')`), ['the answers of a chat']],
      [all('time', 'e.remove()'), ['the time of an answer']],
      [all('[data-row-gap]', `e.removeAttribute('data-row-gap')`), ['the start of an answer']],
    ]);

    await room('<div contenteditable=true></div><button data-cds=ModelSelector aria-expanded=false></button><div id=portal-root></div>');
    await is([], 'another editor, menus closed and no account yet');
    for (const [html, name] of [
      ['<div data-cds=ChatComposer><div contenteditable=true></div></div>', 'the message box'],
      ['<div data-session-id=x><div class=ProseMirror></div></div>', 'the sources for @'],
      ['<div data-testid=mention-dropdown><div role=option></div></div>', 'the @ popup'],
      ['<div data-positioning=floating data-placement=top></div>', 'the / menu'],
      ['<button data-cds=ModelSelector aria-expanded=true></button>', 'the model menu'],
      ['<button data-testid=epitaxy-cds-model-selector></button>', 'the list of models'],
    ]) { await room(html); await is([name], name); }

    // What each plugin has is its own. `from` is a plugin's script: it has its own finder, and says whose it is.
    await room('');
    const find = fs.readFileSync(path.join(CORE, 'find.js'), 'utf8').replace('SURE = 5000', 'SURE = 700');
    await ev(`window.watching=0;{const O=MutationObserver;window.MutationObserver=class extends O{observe(...a){watching++;super.observe(...a)}disconnect(){watching--;super.disconnect()}}}
      delete window.__VenclaveClaude;window.from=new Function('owner','points','quiet',${JSON.stringify(`window.__VenclaveOwner=owner;${find};return watchPoints(points,null,quiet)`)});
      window.got=[];window.open=0;window.hear=owner=>{const n=window.__VenclaveClaude.next(owner);if(!n)return;open++;n.then(r=>{open--;if(r){got.push(r.point);hear(owner)}})};
      window.looks=0;window.point=(name,when)=>({name,when,ways:[()=>{if(name==='q')looks++;return []}],right:()=>true,without:'x'});0`);
    const got = () => ev('got'), touch = () => ev(`document.body.append(document.createElement('i'));0`);

    // A quiet point is looked at when its owner asks, also with another plugin that watches the page.
    await ev(`window.quiet=from('a',[point('q','#proof')],true);hear('a');window.loud=from('b',[point('l','#nowhere')]);hear('b');0`);
    await nap(400); await room('<i id=proof></i>'); await touch(); await nap(1200); assert.deepEqual([await ev('looks'), await got()], [0, []], 'not asked');
    await ev('quiet.look();0'); await nap(1400); assert.deepEqual(await got(), ['q'], 'asked');

    // A point's deadline goes with its last owner: a plugin that starts again waits as long as at first.
    const late = () => ev(`window.late=from('c',[point('d','#proof')]);hear('c');0`);
    await ev('got.length=0'); await late(); await nap(600); await ev('late();0'); await late(); await nap(500); assert.deepEqual(await got(), [], 'not sure yet');
    await nap(800); assert.deepEqual(await got(), ['d']); await ev('late();0');

    // A listener ends with its owner.
    await ev('(async()=>{for(let i=0;i<100;i++){const end=from("c",[point("d","#nowhere")]);hear("c");end()}})()'); await nap(100);
    assert.equal(await ev('open'), 2, 'one for each plugin that is there');
    await ev(`hear('b');0`); await nap(50); assert.equal(await ev('open'), 2, 'one for each, also when asked again');

    assert.equal(await ev('watching'), 1); await ev('loud();0'); assert.equal(await ev('watching'), 0, 'no page watch for the quiet one');
    await ev('quiet();0'); await nap(50); assert.deepEqual(await ev('[open,typeof window.__VenclaveClaude]'), [0, 'undefined']);
    console.log('rooms points ok');
  } finally { await page.close(); }
})().catch(e => { console.log(e.stack.slice(0, 1500)); process.exit(1); });
