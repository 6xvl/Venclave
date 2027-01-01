// Asks the running Claude through the Door plugin.   node cli.js <ping | processes | pages | cleaned | memory | watch [seconds] [selector] | code <folder>>
// `memory` is asked of Windows: the real RAM of Claude and everything it started, `reserved` is only set aside.
// `watch` tells what appears, goes, moves or gets covered in the top strip of the page, and where in Claude's code it is drawn.
// `code` saves the script and style files the page is running into a folder, for a code search.
const net = require('net'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

function ask(command, file, asked) {
  file = file || path.join(process.env.VENCLAVE_DIR || path.join(process.env.APPDATA, 'Venclave'), 'data', 'Door.key.json');
  return new Promise((resolve, reject) => {
    let door;
    try { door = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return reject(new Error('the door is not open: is Claude running, with the Door plugin on?')); }
    let text = '';
    const socket = net.connect(door.pipe, () => socket.write(JSON.stringify({ key: door.key, command, with: asked }) + '\n'));
    socket.setEncoding('utf8');
    socket.on('data', part => { text += part; });
    socket.on('error', e => reject(new Error('the door does not answer: ' + e.message)));
    socket.on('close', () => {
      try { const a = JSON.parse(text); a.error ? reject(new Error(a.error)) : resolve(a.ok); } catch (e) { reject(new Error('the door gave no answer')); }
    });
  });
}

const SCRIPT = `$perf=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | % { $perf[[int]$_.IDProcess]=$_ }
@(Get-CimInstance Win32_Process | % { $q=$perf[[int]$_.ProcessId]; if ($q) { [pscustomobject]@{ pid=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; name=$_.Name; chat=($_.CommandLine -match '--input-format'); ram=[math]::Round($q.WorkingSetPrivate/1MB); reserved=[math]::Round($q.PrivateBytes/1MB); peak=[math]::Round($_.PeakWorkingSetSize/1KB) } } }) | ConvertTo-Json -Compress`;

// Every chat with its helpers in one line, the rest of Claude one by one.
function tree(all, app, kinds) {
  // Windows uses process ids again, so a parent can be a stranger, and even its own grandchild.
  const below = (pid, seen = new Set([app, pid])) => all.filter(p => p.parent === pid && !seen.has(p.pid) && seen.add(p.pid)).flatMap(p => [p, ...below(p.pid, seen)]);
  const rows = [];
  for (const p of [all.find(x => x.pid === app), ...all.filter(x => x.parent === app && x.pid !== app)].filter(Boolean)) {
    const helpers = p.pid === app ? [] : below(p.pid);
    rows.push({ kind: p.chat ? 'chat' : kinds[p.pid] || p.name, pid: p.pid, ram: p.ram, reserved: p.reserved, peak: p.peak, helpers: helpers.length, helpersRam: helpers.reduce((n, h) => n + h.ram, 0) });
  }
  return rows.sort((a, b) => b.ram + b.helpersRam - a.ram - a.helpersRam);
}

// One line per change: when, what, from what to what, and the nearest functions that draw it.
const line = r => `${String(r.at).padStart(6)} ms  ` + (r.cut ? `${r.cut} more of ${r.of} left out: name a narrower selector` : r.mark ? `MARK ${r.mark} ${r.is}  ${r.on}`
  : `${r.from ? r.from + ' > ' : ''}${r.is}${r.by ? ' by ' + r.by : ''}  ${r.what}  ${r.place || ''}\n             drawn by ${r.drawnBy.slice(0, 5).join(' < ')}`);

async function main(command, ...more) {
  if (command === 'watch') return (await ask('watch', undefined, { seconds: Number(more[0]) || 0, where: more[1] })).map(line).join('\n');
  if (command === 'tree') {
    const result = { components: [], elements: [] }, token = require('crypto').randomUUID();
    let from = 0;
    do { const p = await ask('tree', undefined, { from, token }); result.components.push(...p.components); result.elements.push(...p.elements); from = p.next; } while (from !== null);
    return JSON.stringify(result);
  }
  if (command === 'code') {
    if (!more[0]) throw new Error('code needs a folder to save in');
    fs.mkdirSync(more[0], { recursive: true });
    if (fs.readdirSync(more[0]).length) throw new Error('the folder is not empty: name a new one');
    let from = 0, of = 0;
    while (from !== null) {
      const piece = await ask('code', undefined, { from });
      for (const [name, text] of Object.entries(piece.files)) if (/^[\w.@~-]+\.(js|css)$/.test(name)) fs.writeFileSync(path.join(more[0], name), text, { flag: 'wx' });
      ({ next: from, of } = piece);
    }
    return of + ' files saved';
  }
  if (command !== 'memory') return ask(command || 'ping');
  const { pid } = await ask('ping'), kinds = Object.fromEntries((await ask('processes')).map(p => [p.pid, p.name || p.type]));
  return tree(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', SCRIPT], { maxBuffer: 1 << 26 }).toString()), pid, kinds);
}

module.exports = { ask, tree };
if (require.main === module) main(...process.argv.slice(2)).then(r => Array.isArray(r) ? console.table(r) : console.log(r), e => { console.error(e.message); process.exitCode = 1; });
