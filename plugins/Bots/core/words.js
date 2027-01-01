const { createHash } = require('node:crypto');

const block = /^<\/?(?:br|hr|p|div|h\d|li|ul|ol|dl|dt|dd|tr|t[dh]|table|details|summary|blockquote|pre)\b/i;
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// What a person sees of a GitHub comment, line by line: no hidden comments, tags, pictures or Markdown marks. Code stays as it is.
function lines(markdown) {
  const code = [], keep = text => `\uE000${code.push(text) - 1}\uE001`;
  return String(markdown ?? '').replace(/[\uE000\uE001\r]/g, '')
    .replace(/<!--[^]*?(?:-->|$)|(```|~~~)[^\n`]*\n([^]*?)(?:\1|$)|`([^`\n]+)`|<((?:https?:\/\/|mailto:)[^<>\s]+)>|<\/?[a-z][a-z0-9-]*(?:[\s\/][^<>]*)?>/gi, (all, fence, fenced, inline, link) =>
      fenced != null ? '\n' + fenced.split('\n').map(keep).join('\n') + '\n' : inline || link ? keep(inline || link) : block.test(all) ? '\n' : '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/!\[[^\[\]\n]*\]\([^()\n]*\)/g, '').replace(/\[([^\[\]\n]*)\]\([^()\n]*\)/g, '$1')
    .replace(/^ ?(?:(?:#{1,6} |> ?|[-*+] (?:\[[ x]\] )?))+/gim, '').replace(/^[-=|:*_ ]+$/gm, '')
    .replace(/(\*\*|~~)([^\n]+?)\1/g, '$2').replace(/(^|[^\w*])\*(?=\S)([^*\n]+)\*(?!\w)/gm, '$1$2').replace(/(^|\W)(__?)(?=\S)([^_\n]+)\2(?!\w)/gm, '$1$3')
    .replace(/\\([\\`*_{}[\]()#+.!<>~|-])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/\uE000(\d+)\uE001|&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,6}));/g, (all, at, name, number) => at ? code[at] : name ? entities[name] : String.fromCodePoint(+number))
    .split('\n').map(line => line.trim()).filter(Boolean);
}

// Which lines a comment had: a short hash and the length of each, enough to tell later what was added, without keeping the text.
// '' when there are too many.
const MOST = 40;
const hash = line => createHash('sha256').update(line).digest('hex').slice(0, 6);
const marks = markdown => { const all = lines(markdown); return all.length > MOST ? '' : all.map(line => hash(line) + line.length.toString(36).padStart(4, '0')).join(''); };

function added(all, before) {
  const old = String(before || '').match(/.{10}/g)?.map(mark => ({ hash: mark.slice(0, 6), length: parseInt(mark.slice(6), 36) })) || [];
  const take = line => { const at = old.findIndex(x => x.length === line.length && x.hash === hash(line)); if (at >= 0) old.splice(at, 1); return at >= 0; };
  if (!old.length || all.length > 2 * MOST) return [];
  // A line that goes on after what it was: only the rest is new.
  return all.filter(line => !take(line)).map(line => {
    const begun = old.filter(x => line[x.length] === ' ' && x.hash === hash(line.slice(0, x.length))).sort((a, b) => b.length - a.length)[0];
    if (!begun) return line;
    old.splice(old.indexOf(begun), 1);
    return line.slice(begun.length + 1);
  });
}

// The text of a comment. With the marks of how it was before, only what was added, if anything was.
function words(markdown, before) {
  const all = lines(markdown), more = added(all, before);
  return (more.length ? more : all).join(' ') || 'no text';
}

module.exports = { words, marks };
