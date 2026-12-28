window.__VenclaveTurnCost?.leave();
window.__VenclaveTurnCost = (() => {
  const row = '[data-testid="assistant-message"][data-turn-key]';
  // While it runs an answer shows its time there, and when it is done how long ago that was, beside its buttons.
  const status = '[data-cds="TurnStatus"][data-state="busy"]', footer = '[data-testid="message-actions"] time';
  const labels = new Map(), prices = new Map();
  let frame = 0, timer, pause, ran, waiting, pending, signature, latest, stopped = false;
  const dollars = n => n > 0 && n < .01 ? '<$0.01' : '$' + n.toFixed(2);
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  function draw() {
    frame = 0;
    const sessions = new Map(), seen = new Set();
    let busy = false;
    for (const line of document.querySelectorAll(`${row} ${status}, ${row} ${footer}`)) {
      const running = line.dataset.state === 'busy';
      const time = !running ? line : [...line.querySelectorAll('[data-cds-row] span > span')].find(e =>
        e.childElementCount === 0 && /^(?:\d+h\s*)?(?:\d+m\s*)?\d+s$|^\d+m$/.test(e.textContent.trim()));
      if (!time) continue;
      if (running && doneOnly) continue;
      const root = line.closest(row), id = chatOf(root), key = root.dataset.turnKey;
      if (!id) continue;
      busy ||= running;
      if (!sessions.has(id)) sessions.set(id, new Set());
      sessions.get(id).add(key);
      const cost = prices.get(id)?.[key];
      if (!cost) continue;
      seen.add(time);
      let label = labels.get(time);
      if (!label) {
        label = document.createElement('span');
        label.dataset.venTurnCost = '';
        label.className = time.className;
        label.style.whiteSpace = 'pre';   // keeps the space before the dot
        labels.set(time, label);
      }
      const text = ' · ' + (cost.known ? dollars(cost.dollars) + (cost.unknown ? '+' : '') : compact.format(cost.unknown).toLowerCase() + ' tokens');
      const parts = [['New input', 'input'], ['From cache', 'read'], ['Written to cache', 'write'], ['Output', 'output'], ['Web search', 'search'], ['Agents', 'agents']];
      const details = (cost.known ? parts.map(([name, k]) => `${name}: ${dollars(cost[k])}`) : []);
      if (cost.unknown) details.push(`Unpriced: ${cost.unknown.toLocaleString('en')} tokens`);
      const providers = { claude: 'Claude subscription', codex: 'Codex subscription', deepseek: 'DeepSeek API (real spend estimate)' };
      for (const [provider, amount] of Object.entries(cost.providers)) details.push(`${providers[provider]}: ${dollars(amount)}`);
      if (cost.known) details.push("What this would cost at API prices. A subscription isn't billed this way.");
      if (label.textContent !== text) label.textContent = text;
      const title = details.join('\n');
      if (label.title !== title) label.title = title;
      if (label.previousSibling !== time) time.after(label);
    }
    for (const [time, label] of labels) if (!seen.has(time)) { label.remove(); labels.delete(time); }
    for (const id of prices.keys()) if (!sessions.has(id)) prices.delete(id);
    const request = [...sessions].map(([id, keys]) => [id, [...keys]]);
    latest = request;
    const next = JSON.stringify([request, busy]);
    if (next !== signature) { signature = next; send(request); }
    // Agents can go on after their answer is done, so it is asked for again, less and less often.
    if (busy !== ran) { ran = busy; pause = busy ? 1000 : 2000; clearTimeout(timer); timer = null; }
    if (request.length && !timer) {
      timer = setTimeout(() => { timer = null; if (!document.hidden) send(latest); schedule(); }, pause);
      if (!busy) pause = Math.min(pause * 2, 30000);
    }
    if (!request.length) { clearTimeout(timer); timer = null; }
  }
  function send(request) {
    if (waiting) { const resolve = waiting; waiting = null; resolve(request); }
    else pending = request;
  }
  function schedule() { if (!frame && !stopped) frame = requestAnimationFrame(draw); }
  const own = node => (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-ven-turn-cost]');
  const observer = new MutationObserver(changes => {
    if (changes.some(m => !own(m.target) && (m.type !== 'childList' || [...m.addedNodes, ...m.removedNodes].some(n => !own(n))))) schedule();
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-turn-key', 'data-state'] });
  schedule();
  return {
    next() { if (pending) { const request = pending; pending = null; return request; } return new Promise(resolve => { waiting = resolve; }); },
    load(rows) { for (const [id, values] of rows) prices.set(id, values); schedule(); },
    leave() {
      stopped = true; observer.disconnect(); cancelAnimationFrame(frame); clearTimeout(timer);
      for (const label of labels.values()) label.remove();
      send(null);
      delete window.__VenclaveTurnCost;
    },
  };
})();
