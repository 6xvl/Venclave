const { randomUUID } = require('node:crypto');
const LIMIT = 100;

function append(state, rows) {
  const outbox = [...(state.outbox || []), ...rows], active = new Set(state.inFlight || []);
  let compacted = state.compacted || 0;
  while (outbox.length > LIMIT) {
    const available = outbox.map((row, i) => ({ row, i })).filter(({ row }) => !active.has(row.id) && !row.handover);
    const first = available.find(({ row }, i) => row.url && available.slice(i + 1).some(next => next.row.url === row.url));
    const pair = first ? [first, available.find(({ row, i }) => i > first.i && row.url === first.row.url)] : available.slice(0, 2);
    if (pair.length < 2) {
      // Do not drop handovers or alter active work. The poll can retry its unchanged cursor.
      throw Object.assign(Error('The outbox is full.'), { code: 'OUTBOX_FULL' });
    }
    const [a, b] = pair;
    const count = (a.row.count || 1) + (b.row.count || 1);
    const url = first ? a.row.url : undefined;
    const line = `${count} older PR updates combined${url ? ` for ${url}` : ' across pull requests'}; individual details are no longer queued.`;
    outbox[a.i] = { id: randomUUID(), count, url, ready: a.row.ready, dossier: line };
    outbox.splice(b.i, 1);
    compacted++;
  }
  return { ...state, outbox, compacted };
}
module.exports = { append };
