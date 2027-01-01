// The code Claude's page is running, piece by piece: its own script and style files, which the installed app doesn't have.
// Only the files Anthropic delivers for everybody. What is written in the page itself, or names its own address, can hold data.
const OURS = /^https:\/\/assets-proxy\.anthropic\.com\/claude-ai\/(?:[\w.-]+\/)*[\w.@~-]+\.(?:js|css)$/;
const PIECE = 3e6;   // characters per answer, so that neither the app nor the pipe has to hold it all at once

const base = url => String(url).split('/').pop();

// `from` is the place in the list to go on at; the answer says where the next piece starts, or null at the end.
async function code(send, hear, from) {
  const found = new Map();
  hear((method, p) => {
    const file = method === 'Debugger.scriptParsed' ? p : method === 'CSS.styleSheetAdded' ? p.header : null, url = file && (file.url || file.sourceURL);
    if (url && !file.hasSourceURL && !file.isInline && OURS.test(url)) found.set(base(url), method[0] === 'D' ? ['Debugger.getScriptSource', { scriptId: p.scriptId }, 'scriptSource'] : ['CSS.getStyleSheetText', { styleSheetId: p.header.styleSheetId }, 'text']);
  });
  await send('Debugger.setSkipAllPauses', { skip: true }).catch(() => {});
  await send('Debugger.enable'); await send('Debugger.setSkipAllPauses', { skip: true });
  await send('DOM.enable'); await send('CSS.enable');
  const names = [...found.keys()].sort(), files = {};
  let at = from, size = 0;
  for (; at < names.length && size < PIECE; at++) {
    const [method, params, key] = found.get(names[at]);
    size += (files[names[at]] = (await send(method, params))[key]).length;
  }
  return { files, of: names.length, next: at < names.length ? at : null };
}

module.exports = { code, OURS };
