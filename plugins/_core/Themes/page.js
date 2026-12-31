// Runs in Claude's page. It reads the page's own stylesheets and repeats every rule that gives a variable a colour, with
// that colour moved into the theme. So it needs no list of Claude's colours, and new ones are themed by themselves.
(function () {
  var before = window.__VenclaveThemes;
  // The only names it looks for, by their ending. One that is gone is left out, and its control with it.
  var ROLES = {
    sidebar: /-sidebar-bg$|-surface-sidebar$/, side: /-surface-0$/, back: /-surface-1$/, card: /-surface-2$/, raised: /-surface-popover$/,
    text: /-text-primary$/, dim: /-text-secondary$/, accent: /-fill-accent$/, brand: /-fill-brand$/, onAccent: /-on-(accent|brand)$/,
    sans: /-font-sans$/, mono: /-font-mono$/, size: /-font-size-prose$/, monoSize: /-font-size-code$/, width: /-transcript-measure$/,
  };
  var BLOCK = 12;   // a rule with this many variables sets up a page, not one part of it
  var root = document.documentElement, dark = matchMedia('(prefers-color-scheme: dark)');
  var sheet = before ? before.hand() : new CSSStyleSheet();
  var known = new WeakMap(), chosen = null, names = {}, alike = {}, branded = new Set(), rules = [], later = 0, leaving = 0, logo = '';
  if (!before) document.adoptedStyleSheets = document.adoptedStyleSheets.concat(sheet);

  // ---- colours: [r, g, b, a], all from 0 to 1 but a colour's parts to 255
  var pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  function read(text) {
    var t = String(text).trim(), hsl = /^([\d.]+)(?:deg)?\s+([\d.]+%)\s+([\d.]+%)$/.exec(t);
    if (hsl) t = 'hsl(' + hsl.slice(1).join(' ') + ')';
    if (/var\(|currentcolor|^(inherit|initial|unset|revert|transparent)/i.test(t) || !CSS.supports('color', t)) return null;
    pen.fillStyle = '#000';
    pen.fillStyle = t;
    var s = pen.fillStyle, c;
    if (s[0] === '#') c = [1, 3, 5].map(function (i) { return parseInt(s.slice(i, i + 2), 16); }).concat(1);
    else if (/^rgba?\(/.test(s)) c = s.match(/[\d.]+/g).map(Number);
    else {
      pen.clearRect(0, 0, 1, 1);
      pen.fillRect(0, 0, 1, 1);
      c = Array.from(pen.getImageData(0, 0, 1, 1).data);
      c[3] /= 255;
    }
    c.triple = !!hsl;
    return c;
  }
  function lab(c) {
    var v = c.slice(0, 3).map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    var l = Math.cbrt(0.4122214708 * v[0] + 0.5363325363 * v[1] + 0.0514459929 * v[2]);
    var m = Math.cbrt(0.2119034982 * v[0] + 0.6806995451 * v[1] + 0.1073969566 * v[2]);
    var s = Math.cbrt(0.0883024619 * v[0] + 0.2817188376 * v[1] + 0.6299787005 * v[2]);
    var a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, chroma: Math.hypot(a, b), hue: Math.atan2(b, a) * 180 / Math.PI };
  }
  function mix(a, b, t) { return [0, 1, 2].map(function (i) { return a[i] + (b[i] - a[i]) * t; }).concat(1); }
  function over(c, ground) { return mix(ground, c, c[3]); }
  function write(c, triple) {
    var v = c.slice(0, 3).map(Math.round), a = c[3] === undefined ? 1 : c[3];
    if (!triple) return a === 1 ? '#' + v.map(function (x) { return x.toString(16).padStart(2, '0'); }).join('') : 'rgba(' + v.join(',') + ',' + +a.toFixed(3) + ')';
    var p = v.map(function (x) { return x / 255; }), hi = Math.max.apply(0, p), lo = Math.min.apply(0, p), l = (hi + lo) / 2, d = hi - lo;
    var h = !d ? 0 : hi === p[0] ? ((p[1] - p[2]) / d + 6) % 6 : hi === p[1] ? (p[2] - p[0]) / d + 2 : (p[0] - p[1]) / d + 4;
    return (h * 60).toFixed(1) + ' ' + (d ? d / (1 - Math.abs(2 * l - 1)) * 100 : 0).toFixed(1) + '% ' + (l * 100).toFixed(1) + '%';
  }

  // ---- Claude's stylesheets: every rule with variables, and what it stands in
  function head(rule) {
    if (rule.selectorText) return rule.selectorText;
    if (rule instanceof CSSMediaRule) return '@media ' + rule.conditionText;
    if (rule instanceof CSSSupportsRule) return '@supports ' + rule.conditionText;
    if (rule instanceof CSSContainerRule) return '@container ' + rule.conditionText;
    if (rule instanceof CSSLayerBlockRule && rule.name) return '@layer ' + rule.name;
    return null;
  }
  function walk(list, inside, out) {
    for (var i = 0; i < list.length; i++) {
      var rule = list[i];
      if (rule.styleSheet) { try { walk(rule.styleSheet.cssRules, inside, out); } catch (e) {} continue; }
      var at = head(rule);
      if (!at) continue;
      var style = rule.style, vars = [], ground = '';
      if (style) {
        for (var k = 0; k < style.length; k++) {
          var name = style[k];
          if (name[0] !== '-' || name[1] !== '-') continue;
          var value = style.getPropertyValue(name).trim();
          vars.push({ name: name, value: value, colour: read(value), strong: !!style.getPropertyPriority(name) });
        }
        ground = style.backgroundColor || style.background || '';
        if (ground.indexOf('var(') < 0) ground = '';
      }
      if (vars.length || ground) out.push({ inside: inside, at: at, vars: vars, ground: ground });
      if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules, inside.concat(at), out);
    }
    return out;
  }
  function gather() {
    rules = [];
    Array.from(document.styleSheets).concat(document.adoptedStyleSheets).forEach(function (s) {
      if (s === sheet) return;
      var kept = known.get(s), n;
      try { n = s.cssRules.length; } catch (e) { return; }   // another site's
      if (!kept || kept.n !== n) known.set(s, kept = { n: n, rules: walk(s.cssRules, [], []) });
      rules = rules.concat(kept.rules);
    });
    var seen = new Map();
    rules.forEach(function (r) { r.vars.forEach(function (v) { seen.set(v.name, (seen.get(v.name) || 0) + 1); }); });
    names = {};   // the most used name of each, and all of them
    alike = {};
    Object.keys(ROLES).forEach(function (role) {
      alike[role] = Array.from(seen.keys()).filter(function (name) { return ROLES[role].test(name); });
      names[role] = alike[role].slice().sort(function (a, b) { return seen.get(b) - seen.get(a); })[0];
    });
  }

  // The variables of Claude's own colour: its brand fill with all its states, and those they point to. Nothing else goes by
  // its orange, since a warning is orange too.
  function family() {
    branded = new Set();
    if (!names.brand) return;
    var left = [];
    var add = function (name) { if (!branded.has(name)) { branded.add(name); left.push(name); } };
    rules.forEach(function (r) { r.vars.forEach(function (v) { if (v.name === names.brand || v.name.indexOf(names.brand + '-') === 0) add(v.name); }); });
    for (var name; (name = left.pop());) {
      rules.forEach(function (r) { r.vars.forEach(function (v) {
        if (v.name === name) (v.value.match(/var\(\s*--[\w-]+/g) || []).forEach(function (x) { add(x.replace(/^var\(\s*/, '')); });
      }); });
    }
  }

  function mode() { var m = root.dataset.mode; return m === 'light' || m === 'dark' ? m : dark.matches ? 'dark' : 'light'; }
  function matches(at) { try { return root.matches(at); } catch (e) { return false; } }
  function setsUp(r) { return r.vars.length >= BLOCK || matches(r.at); }

  // What Claude itself shows now, without us.
  function probe(property, value) {
    var home = root, block = rules.filter(function (r) { return r.vars.length >= BLOCK; });
    if (!block.some(function (r) { return matches(r.at); })) {
      for (var i = 0; i < block.length && home === root; i++) { try { home = document.querySelector(block[i].at) || root; } catch (e) {} }
    }
    var d = document.createElement('i');
    d.style.cssText = 'position:absolute;visibility:hidden;transition:none!important;' + property + ':' + value;
    home.appendChild(d);
    var got = getComputedStyle(d).getPropertyValue(property);
    d.remove();
    return got;
  }
  function theirs() {
    var body = getComputedStyle(document.body), out = {};
    var get = function (role) { return names[role] ? read(probe('color', 'var(' + names[role] + ')')) : null; };
    var white = mode() === 'dark' ? [25, 25, 25, 1] : [255, 255, 255, 1], seen = read(body.backgroundColor);
    out.back = get('back') || (seen && seen[3] ? seen : white);
    out.side = get('side') || out.back;
    out.card = get('card') || out.back;
    out.text = over(get('text') || read(body.color) || [128, 128, 128, 1], out.back);
    out.dim = over(get('dim') || mix(out.text, out.back, 0.35), out.back);
    out.raised = get('raised') || out.card;
    out.accent = get('accent');
    out.brand = get('brand');
    return out;
  }

  // ---- from Claude's colours to the theme's
  function mover(from, to) {
    var ends = mode() === 'dark' ? [[0, 0, 0, 1], [255, 255, 255, 1]] : [[255, 255, 255, 1], [0, 0, 0, 1]];
    var steps = [];
    ['back', 'side', 'card', 'raised', 'dim', 'text'].forEach(function (k) {
      var l = lab(from[k]).l;
      if (!steps.some(function (s) { return Math.abs(s.l - l) < 0.004; })) steps.push({ l: l, c: to[k] });
    });
    steps.sort(function (a, b) { return a.l - b.l; });
    // Past the last step it goes on toward black or white, but not all the way.
    var low = steps[0], high = steps[steps.length - 1];
    if (low.l > 0.01) steps.unshift({ l: 0, c: mix(low.c, [0, 0, 0, 1], 0.4) });
    if (high.l < 0.99) steps.push({ l: 1, c: mix(high.c, [255, 255, 255, 1], 0.4) });
    // Red stays red; only what is a shade of `one` becomes one of `other`.
    var shade = function (o, one, other, near) {
      var base = one && lab(one);
      if (!base || base.chroma < 0.035 || Math.abs((o.hue - base.hue + 540) % 360 - 180) > near) return null;
      var d = o.l - base.l;
      return d > 0 ? mix(other, [255, 255, 255, 1], d / (1 - base.l)) : mix(other, [0, 0, 0, 1], -d / base.l);
    };
    return function (c, name) {
      var o = lab(c), out;
      if (o.chroma < 0.035) {
        var i = 1;
        while (i < steps.length - 1 && steps[i].l < o.l) i++;
        var a = steps[i - 1], b = steps[i];
        out = mix(a.c, b.c, Math.max(0, Math.min(1, (o.l - a.l) / (b.l - a.l || 1))));
      } else {
        out = branded.has(name) && shade(o, from.brand, to.brand, 10) || shade(o, from.accent, to.accent, 25);
        if (!out) return null;
      }
      out[3] = c[3];
      return write(out, c.triple);
    };
  }

  function rule(r, lines) {
    if (!lines.length) return '';
    return r.inside.concat(r.at).join('{') + '{' + lines.join(';') + '}'.repeat(r.inside.length + 1) + '\n';
  }
  // Gives one of Claude's variables a value wherever Claude sets it.
  function everywhere(role, value, only) {
    return rules.map(function (r) {
      if (only && !only(r)) return '';
      return rule(r, r.vars.filter(function (v) { return alike[role].indexOf(v.name) >= 0; }).map(function (v) { return v.name + ':' + value + '!important'; }));
    }).join('');
  }

  function colours(theme, contrast) {
    var from = theirs(), to = {}, by = contrast / 100, pole = mode() === 'dark' ? [255, 255, 255, 1] : [0, 0, 0, 1];
    Object.keys(from).forEach(function (k) { to[k] = theme && theme[k] ? read(theme[k]) : from[k]; });
    if (theme) to.brand = to.accent;   // a theme has one
    if (theme) to.raised = mode() === 'dark' ? mix(to.card, to.text, 0.04) : to.card;
    ['text', 'dim'].forEach(function (k) { to[k] = by < 1 ? mix(to[k], to.back, (1 - by) * 0.7) : mix(to[k], pole, by - 1); });
    var move = mover(from, to), out = '';
    rules.forEach(function (r) {
      var lines = [];
      r.vars.forEach(function (v) {
        var c = v.colour && v.colour[3] ? move(v.colour, v.name) : null;
        if (c) lines.push(v.name + ':' + c + (v.strong ? '!important' : ''));
      });
      out += rule(r, lines);
    });
    // Claude can use one colour for two of these where the theme has two.
    ['side', 'back', 'card', 'raised', 'text', 'dim'].forEach(function (k) { out += everywhere(k, write(to[k]), setsUp); });
    // The sidebar is painted by many rules, as a menu too when it slides out. In a theme it has one colour.
    if (theme) out += everywhere('sidebar', write(to.side));
    if (theme) out += everywhere('onAccent', lab(to.accent).l > 0.68 ? '#0b0b0b' : '#ffffff', setsUp);
    return out;
  }

  // A picture has its colour inside. Where Claude gives one its own colour as well, like the dots of a chat at work, it is
  // filled with that: the same shape in the theme's colour.
  var inks = null;
  function pictures() {
    var svg = 'http://www.w3.org/2000/svg', out = '';
    if (inks) inks.remove();
    inks = document.createElementNS(svg, 'svg');
    inks.setAttribute('aria-hidden', 'true');
    inks.style.cssText = 'position:absolute;width:0;height:0';
    branded.forEach(function (name) {
      var f = document.createElementNS(svg, 'filter'), flood = document.createElementNS(svg, 'feFlood'), shape = document.createElementNS(svg, 'feComposite');
      f.id = 'ven-ink' + name;
      f.setAttribute('color-interpolation-filters', 'sRGB');
      flood.style.floodColor = 'var(' + name + ')';
      shape.setAttribute('in2', 'SourceAlpha');
      shape.setAttribute('operator', 'in');
      f.append(flood, shape);
      inks.appendChild(f);
      out += ':is([style^="color: var(' + name + ')"],[style*="; color: var(' + name + ')"]) [style*="background-image"]{filter:url(#' + f.id + ')}\n';
    });
    root.appendChild(inks);
    return out;
  }

  // Who answers, like in a group chat: a circle with a logo and a name at the start of each answer, and nothing at the person's
  // own messages. Claude marks the first row of an answer as an article. For an answer of someone else a plugin sets --ven-who
  // (the name) and --ven-logo (a white picture, and a black one in --ven-logo-dark) on it, or --ven-mark (a letter) for one
  // without a logo. Circle and logo are one layer: as two they came apart while Claude worked.
  function faces(theme) {
    var ink = names.brand || names.accent, fill = ink ? 'var(' + ink + ')' : '#d97757', answer = ANSWER_START;
    var circle = read(theme ? theme.accent : probe('color', fill)), light = !!circle && lab(circle).l > 0.72, on = light ? '#000' : '#fff';   // as inkOn does
    if (!logo) claudeLogo().then(function (path) { if (path) { logo = path; soon(); } });
    return answer + '::before{content:var(--ven-mark,"' + (logo ? '' : 'C') + '");position:absolute;top:0;box-sizing:border-box;width:24px;height:24px;margin-left:-26px;border-radius:50%;'
      + 'display:grid;place-items:center;font:600 12px/1 system-ui;color:' + on + ';background:' + (light ? 'var(--ven-logo-dark,' : '') + 'var(--ven-logo,' + (logo ? logoOf(logo, on) : 'linear-gradient(#0000,#0000)') + ')' + (light ? ')' : '') + ' center/15px 15px no-repeat,' + fill + '}\n'
      + answer + ANSWER_PART + '::before{content:var(--ven-who,"Claude");display:block;margin:0 0 2px 4px;font-size:12px;line-height:18px;font-weight:600;opacity:.75}\n';
  }

  function build() {
    clearTimeout(later);
    later = 0;
    if (!chosen) return;
    gather();
    family();
    sheet.replaceSync('');
    var c = chosen, out = '', theme = c[mode()];
    watchFaces(c.faces);
    var font = function (name) { return '"' + name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 60) + '"'; };
    var length = function (v) { return /^\d{1,4}(px|%)$/.test(v) ? v : ''; };
    if (theme || c.contrast !== 100) out += colours(theme, c.contrast);
    if (theme) out += pictures();
    if (c.font.trim()) out += everywhere('sans', font(c.font) + ',system-ui,sans-serif');
    if (c.mono.trim()) out += everywhere('mono', font(c.mono) + ',monospace');
    ['size', 'monoSize', 'width'].forEach(function (k) { if (length(c[k])) out += everywhere(k, length(c[k])); });
    if (c.wrap) out += 'pre,pre code{white-space:pre-wrap!important;overflow-wrap:anywhere!important}\n';
    if (c.faces) out += faces(theme);
    if (c.glass < 100 && names.raised) {
      rules.forEach(function (r) {
        if (r.ground.indexOf('var(' + names.raised) !== 0) return;
        out += rule(r, ['background-color:color-mix(in srgb,var(' + names.raised + ') ' + c.glass + '%,transparent)!important', 'backdrop-filter:blur(18px)!important']);
      });
    }
    sheet.replaceSync(out);
  }
  function soon() { if (!later) later = setTimeout(build, 60); }
  var unwatch = null;
  function watchFaces(on) {
    if (on && !unwatch) unwatch = watchPoints([ANSWER_STARTS]);
    else if (!on && unwatch) { unwatch(); unwatch = null; }
  }

  // Claude loads more styles as it goes, and changes its mode here.
  var styles = new MutationObserver(function (changes) {
    changes.forEach(function (c) { c.addedNodes.forEach(function (n) { if (n.tagName === 'LINK') n.addEventListener('load', soon); }); });
    soon();
  });
  styles.observe(document.head, { childList: true });
  var modes = new MutationObserver(build);
  modes.observe(root, { attributes: true, attributeFilter: ['data-mode', 'class'] });
  dark.addEventListener('change', build);
  window.addEventListener('load', soon);

  window.__VenclaveThemes = {
    apply: function (now) { clearTimeout(leaving); chosen = now; build(); },
    // What this version of Claude can be asked for.
    facts: function () {
      if (!rules.length) gather();
      var widths = [];
      rules.forEach(function (r) { r.vars.forEach(function (v) { if (v.name === names.width && /^\d+px$/.test(v.value) && widths.indexOf(v.value) < 0) widths.push(v.value); }); });
      var own = sheet.disabled;
      sheet.disabled = true;
      var px = function (role) { return names[role] ? Math.round(parseFloat(probe('font-size', 'var(' + names[role] + ')'))) : 0; };
      var out = {
        colours: !!(names.back && names.text), glass: !!names.raised, sans: names.sans, mono: names.mono,
        widths: widths.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); }), size: px('size'), monoSize: px('monoSize'),
      };
      sheet.disabled = own;
      return out;
    },
    // A changed setting starts the plugin again. Its next self takes over, so nothing flashes in between.
    leave: function () { clearTimeout(leaving); leaving = setTimeout(function () { chosen = null; watchFaces(false); sheet.replaceSync(''); if (inks) inks.remove(); }, 1500); },
    hand: function () {
      chosen = null;   // a style that was still loading must not bring this one back
      watchFaces(false);
      clearTimeout(leaving); clearTimeout(later);
      styles.disconnect(); modes.disconnect();
      dark.removeEventListener('change', build); window.removeEventListener('load', soon);
      if (inks) inks.remove();
      return sheet;
    },
  };
})();
