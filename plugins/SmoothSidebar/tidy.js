// For page.js: Search and New on top of Claude's sidebar; settings, Venclave and usage at the bottom. Claude's own buttons stay
// what they are and only get another place or are out of sight. Nothing is hidden before the buttons at the bottom are there, so
// the way to Venclave and to the settings is never lost.
function tidySidebar() {
  var ON = 'data-ven-tidy', TOP = 'data-ven-top', SEATS = 'data-ven-seats';
  var GEAR = ['M9.67 4.14a2.34 2.34 0 0 1 4.66 0 2.34 2.34 0 0 0 3.32 1.91 2.34 2.34 0 0 1 2.33 4.03 2.34 2.34 0 0 0 0 3.83 2.34 2.34 0 0 1-2.33 4.03 2.34 2.34 0 0 0-3.32 1.91 2.34 2.34 0 0 1-4.66 0 2.34 2.34 0 0 0-3.32-1.91 2.34 2.34 0 0 1-2.33-4.03 2.34 2.34 0 0 0 0-3.83 2.34 2.34 0 0 1 2.33-4.03 2.34 2.34 0 0 0 3.32-1.91', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'];
  var S = ':root[' + ON + '] ', N = SIDEBAR_NAV;
  var sheet = document.createElement('style');
  sheet.textContent = `
    ${S}:is(${N.menu},${N.history},${N.venclave},${N.caret}){display:none!important}
    :root[${ON}=code] ${N.rows}{display:none!important}
    ${S}[${TOP}]{display:grid;grid-template-columns:minmax(0,1fr) 36px;gap:6px;margin:4px 0 8px}
    ${S}[${TOP}]>[aria-hidden]{display:none}
    ${S}[${TOP}] li{height:36px;margin:0;border-radius:10px}
    ${S}[${TOP}] li:has(${N.search}){background:var(--cds-fill-ghost-hover,#ffffff12)}
    ${S}[${TOP}] li:has(${N.search}):hover{background:var(--cds-fill-ghost-selected,#ffffff1f)}
    ${S}[${TOP}]>:has(${N.search}){order:-1}
    ${S}${N.search} ${N.hint}{opacity:1}
    ${S}${N.fresh} ${N.label}{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    ${S}${N.fresh} ${N.title}{justify-content:center;padding:0}
    ${S}${N.foot}>button{order:1}
    [${SEATS}]{display:flex;order:2;flex:none}
    [${SEATS}] button{all:unset;box-sizing:border-box;display:grid;place-items:center;width:28px;height:28px;margin-inline-end:4px;border-radius:8px;color:var(--cds-text-secondary,#999);cursor:pointer}
    [${SEATS}] button:last-child{margin:0}
    /* Claude has its usage here only while the sidebar floats. Ours is empty without the Limits plugin. */
    ${N.foot}:has(>${RING}) [data-ven-usage],[data-ven-usage]:not(.vl-on){display:none}
    [${SEATS}] button:hover{background:var(--cds-fill-ghost-hover,#ffffff12);color:var(--cds-text-primary,#eee)}
    [${SEATS}] button:focus-visible{outline:2px solid var(--cds-fill-accent,#257de0);outline-offset:-2px}
    [${SEATS}] svg{display:block}`;
  document.head.append(sheet);

  function button(label, picture, press) {
    var b = document.createElement('button');
    b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
    b.append(picture);
    b.addEventListener('click', press);
    return b;
  }
  function gear() {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    Object.entries({ width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }).forEach(function (a) { s.setAttribute(a[0], a[1]); });
    GEAR.forEach(function (d) { var p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p); });
    return s;
  }
  function venclave() {
    var mark = VenclaveMark.create(22), b = button('Venclave CC', mark.el, function () { mark.play('nod'); window.__ClaudePluginsV2?.open(); });
    b.addEventListener('pointerenter', function () { mark.feel('perk', 1); });
    b.addEventListener('pointerleave', function () { mark.feel('perk', 0); });
    return b;
  }

  var seats = document.createElement('div');
  seats.setAttribute(SEATS, '');
  seats.append(ownRing(), venclave(), button('Settings', gear(), openSettings));

  var marked = null;
  function look() {
    var top = findAll(SIDEBAR_TOP)[0], foot = findAll(SIDEBAR_FOOT)[0], root = document.documentElement;
    if (!top || !foot) return root.removeAttribute(ON);
    if (marked !== top) { marked?.removeAttribute(TOP); marked = top; }
    top.setAttribute(TOP, '');
    if (seats.parentElement !== foot) foot.append(seats);
    root.setAttribute(ON, findAll(SIDEBAR_CODE).length ? 'code' : 'home');
  }
  look();
  return {
    points: [SIDEBAR_TOP, SIDEBAR_FOOT, SIDEBAR_CODE], look: look,
    leave: function () { sheet.remove(); seats.remove(); marked?.removeAttribute(TOP); document.documentElement.removeAttribute(ON); },
  };
}
