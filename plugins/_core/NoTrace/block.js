// Keeps requests from leaving: the device check gets a refusal, usage data gets the answer Claude expects, so that it does not
// keep it for a later try. Main process here, `page` is the same for the usage data a page of Claude sends itself.
const { Readable, Writable } = require('stream');

const DEVICE = /device[_-]?check/i, USAGE = /\/api\/event_logging\//;
const urlOf = input => typeof input === 'string' ? input : String((input && (input.url || input.href)) || input || '');

function tell(method, url, status) {
  try { globalThis.__venclaveNetworkLog?.({ method: String(method || 'POST').toUpperCase(), url, status, blocked: true }); } catch (e) {}
}

// Stands in for what Electron's net.request returns.
function sentNowhere() {
  const request = new Writable({ write(_chunk, _encoding, done) { done(); } });
  Object.assign(request, { setHeader() {}, getHeader() {}, removeHeader() {}, followRedirect() {}, abort() { request.destroy(); },
    getUploadProgress: () => ({ active: false, started: true, current: 0, total: 0 }) });
  request.once('finish', () => request.emit('response', Object.assign(Readable.from([Buffer.from('{}')]), { statusCode: 200, statusMessage: 'OK', headers: {} })));
  return request;
}

// Returns how to let them through again, or null when Electron doesn't let go of its functions.
function block(net) {
  if (!net || typeof net.fetch !== 'function' || typeof net.request !== 'function') return null;
  const { fetch, request } = net;
  let on = true;
  const mine = {
    fetch(input, init) {
      const url = on ? urlOf(input) : '', method = init?.method || input?.method;
      if (DEVICE.test(url)) { tell(method, url, 403); return Promise.resolve(new Response('', { status: 403, statusText: 'Blocked' })); }
      if (USAGE.test(url)) { tell(method, url, 200); return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } })); }
      return fetch.apply(this, arguments);
    },
    request(options) {
      const url = on ? urlOf(options) : '';
      if (USAGE.test(url)) { tell(options.method, url, 200); return sentNowhere(); }
      return request.apply(this, arguments);
    },
  };
  // Another plugin may have wrapped them since, so letting go works from inside too.
  const undo = () => { on = false; if (net.fetch === mine.fetch) net.fetch = fetch; if (net.request === mine.request) net.request = request; };
  try { Object.assign(net, mine); } catch (e) {}
  if (net.fetch === mine.fetch && net.request === mine.request) return undo;
  try { undo(); } catch (e) {}
  return null;
}

const page = on => `(function(on){
  if (location.origin !== 'https://claude.ai') return;
  var state = window.__venclaveUsage;
  if (!state) {
    if (!on) return;
    state = window.__venclaveUsage = {};
    // What is left when the page closes goes out through these two.
    var hold = function (owner, name, answer) {
      var real = owner[name];
      if (real) owner[name] = function (url) { return state.on && ${USAGE}.test(String(url && url.url || url)) ? answer : real.apply(this, arguments); };
    };
    hold(window, 'fetchLater', { activated: false });
    hold(window.navigator, 'sendBeacon', true);
    var fetch = window.fetch;
    window.fetch = function (input) {
      var url = typeof input === 'string' ? input : String(input && (input.url || input.href) || '');
      if (state.on && ${USAGE}.test(url)) return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }));
      return fetch.apply(this, arguments);
    };
  }
  state.on = on;
})(${on});`;

module.exports = { block, page };
