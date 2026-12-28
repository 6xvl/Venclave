// Asks the running Claude through the Door plugin.   node cli.js <ping | processes | pages | cleaned | memory>
// `memory` is asked of Windows: the real RAM of Claude and everything it started, `reserved` is only set aside.
const net = require('net'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

function ask(command, file = path.join(process.env.VENCLAVE_DIR || path.join(process.env.APPDATA, 'Venclave'), 'data', 'Door.key.json')) {
  return new Promise((resolve, reject) => {
    let door;
    try { door = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return reject(new Error('the door is not open: is Claude running, with the Door plugin on?')); }
    let text = '';
    const socket = net.connect(door.pipe, () => socket.write(JSON.stringify({ key: door.key, command }) + '\n'));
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

async function main(command) {
  if (command !== 'memory') return ask(command || 'ping');
  const { pid } = await ask('ping'), kinds = Object.fromEntries((await ask('processes')).map(p => [p.pid, p.name || p.type]));
  return tree(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', SCRIPT], { maxBuffer: 1 << 26 }).toString()), pid, kinds);
}

module.exports = { ask, tree };
if (require.main === module) main(process.argv[2]).then(r => Array.isArray(r) ? console.table(r) : console.log(r), e => { console.error(e.message); process.exitCode = 1; });
