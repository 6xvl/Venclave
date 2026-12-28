// For scripts in Claude's page: Claude's own pictures, read from Claude's scripts, which the browser still has. An update can
// change them, so there is no copy here.
//   iconLetter(name) gives a promise of the letter of an icon like "ArrowClockwise", or of '' when Claude has none by that name.
//                    They are letters of a font
//   claudeLogo()     gives a promise of the path of Claude's logo, drawn in a box of 100 by 100, or of ''. logoOf(path) makes a
//                    picture of it for CSS, in black or in the given colour
//   inkOn(colour)    white for on a dark colour, black for on a light one, as CSS. The browser compares how light the colour
//                    looks, so this follows any theme. From 0.72 of 1 it is light: Claude's orange is 0.67 and has white on it
function inkOn(colour) { return 'oklch(from ' + colour + ' clamp(0,(0.72 - l)*1000,1) 0 0)'; }
function logoOf(path, colour) { return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"' + (colour ? ' fill="' + colour + '"' : '') + '><path d="' + path + '"/></svg>') + '")'; }
function iconLetter(name) {
  return inScripts(name, new RegExp('[{,]"?' + name + '"?:(\\d{5})\\b'), function (found) {
    return +found >= 0xe000 && +found <= 0xf8ff ? String.fromCharCode(+found) : '';   // where fonts keep letters of their own
  });
}
function claudeLogo() { return inScripts('claude logo', /"(m19\.6 66\.5[-\d.a-zA-Z ,]{400,4000})"/, function (found) { return found; }); }

function inScripts(name, says, take) {
  var known = window.__VenclaveIcons || (window.__VenclaveIcons = {});
  if (known[name]) return known[name];
  var from = Array.from(new Set(performance.getEntriesByType('resource').map(function (e) { return e.name; })
    .concat(Array.from(document.querySelectorAll('script[src]'), function (s) { return s.src; })))).filter(function (u) { return /\.js(\?|$)/.test(u); });
  var read = function (u) {
    return fetch(u, { cache: 'force-cache' }).then(function (r) { return r.text(); }).then(function (t) { var at = says.exec(t); return at ? take(at[1]) : ''; }).catch(function () { return ''; });
  };
  var next = function (n) {
    if (n >= from.length) return '';
    return Promise.all(from.slice(n, n + 12).map(read)).then(function (got) { return got.find(Boolean) || next(n + 12); });
  };
  known[name] = Promise.resolve(next(0)).then(function (found) { if (!found) delete known[name]; return found; });
  return known[name];
}
