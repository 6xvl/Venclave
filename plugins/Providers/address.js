// The address of a provider the user adds: https, or http for this PC and the local network, where a key and a chat don't travel
// through the internet unprotected.
const { isIP } = require('net');
// Numbers count only in a whole address of numbers: 10.evil.com is a name like any other.
const NUMBERS = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/, NAMES = /^(localhost|.+\.local|[a-z0-9-]*[a-z][a-z0-9-]*)$/;
const isNear = url => { const host = new URL(url).hostname.replace(/^\[|\]$/g, ''); return (isIP(host) ? NUMBERS : NAMES).test(host); };

// People copy the whole address of a request from the docs. What comes after the part that all requests share is cut off.
function address(typed) {
  let url;
  const text = String(typed).trim();
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'http://' + text); if (!text.includes('://') && !isNear(url)) url = new URL('https://' + text); } catch (e) { throw new Error('This is not an address. It looks like https://api.example.com/v1'); }
  if (url.username || url.password || url.search || url.hash) throw new Error('Give only the address, without a key, a "?" or a "#" in it.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isNear(url))) throw new Error('The address must start with https://. Only a server on this PC or in your network can use http://.');
  return (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/(chat\/completions|responses|messages|models)$/, '');
}

module.exports = { address, isNear };
