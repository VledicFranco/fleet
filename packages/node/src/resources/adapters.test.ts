// Each operating system's adapter: what it makes of the system's own text (any computer runs these), and the one of this
// computer asked for real about a process that holds memory and burns CPU.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { limited, linuxReader, nameOf, procOf, weightOf } from './linux.ts';
import { cpuTimeMs, psTable, usedBytes } from './macos.ts';
import { osMachine } from './port.ts';
import { cpuPct, memoryOf, sessionProcs } from './rules.ts';
import { systemReader } from './system.ts';
import { processLines } from './windows.ts';

const MB = 1024 * 1024;
/** A folder with these files in it. */
function tree(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-resources-'));
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
}

const STAT = '4242 (tmux: a) (b) S 4000 4200 4000 34816 4242 4194304 900 800 0 0 150 50 30 20 20 0 12 0 987654 1234567890 30000 18446744073709551615';
const STATUS = 'Name:\ttmux: a) (b\nPid:\t4242\nVmRSS:\t  300000 kB\nRssAnon:\t  204800 kB\nRssFile:\t   94176 kB\nRssShmem:\t    1024 kB\n';

test('Linux: a process from its stat and status, whatever its name holds; shared program files are not its memory', () => {
  assert.deepEqual(procOf(STAT, STATUS), { pid: 4242, ppid: 4000, pgid: 4200, started: 987654, memBytes: 201 * MB, cpuMs: 2000, endedCpuMs: 500 });
  assert.equal(procOf('', ''), null, 'it ended between the two reads');
  // 3 of its 6 GB swapped out by a computer that runs short: it takes 6 all the same.
  assert.equal(procOf(STAT, 'RssAnon:\t 3145728 kB\nRssFile:\t 1024 kB\nRssShmem:\t 0 kB\nVmSwap:\t 3145728 kB\n')!.memBytes, 6144 * MB);
});

test('Linux: a page that several processes share is split among them; a process that cannot be weighed keeps what its status says', async () => {
  const rollup = (anon: number, shmem: number, swap: number) => `55d0c0000000-7ffd5a5ff000 ---p 00000000 00:00 0    [rollup]\nRss:\t  300000 kB\nPss:\t  120000 kB\nPss_Anon:\t ${anon * 1024} kB\nPss_File:\t 90000 kB\nPss_Shmem:\t ${shmem * 1024} kB\nSwap:\t 999999 kB\nSwapPss:\t ${swap * 1024} kB\nLocked:\t 0 kB\n`;
  assert.equal(weightOf(rollup(50, 7, 3)), 60 * MB);
  assert.equal(weightOf('Rss:\t 300000 kB\nPss:\t 120000 kB\nSwapPss:\t 0 kB\n'), null, 'a kernel that does not split it up');
  assert.equal(weightOf(''), null);
  const stat = (pid: number) => STAT.replace('4242', String(pid));
  const box = tree({ 'proc/10/stat': stat(10), 'proc/10/status': STATUS, 'proc/10/smaps_rollup': rollup(50, 7, 3), 'proc/11/stat': stat(11), 'proc/11/status': STATUS });
  try {
    const reader = linuxReader(path.join(box, 'proc'));
    const own = [...(await reader.processes()).values()];
    await reader.weigh!(own);
    assert.deepEqual(own.map((p) => [p.pid, p.memBytes / MB]), [[10, 60], [11, 201]]);
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});

test('E-11 AC-1: Linux: a program\'s name is that of its file, also after an update put another in its place; Windows: the rest of its line, whatever is in it; macOS: the end of its path', () => {
  assert.equal(nameOf('/opt/a game/game'), 'game');
  assert.equal(nameOf('/opt/game (deleted)'), 'game');
  assert.equal(nameOf('/opt/game (deleted).bin'), 'game (deleted).bin');
  const w = processLines('0 0 0 8192 99\n4 0 0 8192 1 System\n700 4 1000 20971520 1500 my game.exe\n701 700 2000 1048576 15 7 8.exe\n702 700 2000 1048576 15\n.\n');
  assert.deepEqual([...w.values()].map((p) => p.name), [undefined, 'System', 'my game.exe', '7 8.exe', undefined]);
  assert.equal('name' in w.get(702)!, false);
  const { name, ...plain } = w.get(700)!;
  assert.deepEqual(plain, processLines('4 0 0 8192 1\n700 4 1000 20971520 1500').get(700), 'nothing else of a line changes for it');
  const m = psTable('    1     0     1  20480   5:02.10 Mon Jan  5 10:00:00 2026     /sbin/launchd\n  512     1   512 307200 101:04.50 Mon Jan  5 11:30:07 2026     /Applications/My Game.app/Contents/MacOS/My Game  \n  513     1   513 1024 0:00.50 Mon Jan  5 11:30:07 2026    \n');
  assert.deepEqual([...m.values()].map((p) => p.name), ['launchd', 'My Game', undefined]);
  assert.equal(m.get(512)!.started, Date.parse('2026-01-05T11:30:07'));
});

test('E-11 AC-2: this computer, for real: this test is in the reading by its program\'s own name where names are asked for, and nobody has one where they are not', { timeout: 60_000 }, async () => {
  const reader = systemReader();
  try {
    assert.equal((await reader.processes(true)).get(process.pid)?.name, path.basename(fs.realpathSync(process.execPath)));
    const plain = await reader.processes();
    assert.ok(plain.get(process.pid)!.memBytes > MB);
    assert.deepEqual([...plain.values()].filter((p) => 'name' in p), []);
  } finally { reader.rest(); }
});

test('E-11 AC-1: Windows, for real: a program whose name is in no code page of this computer has it whole', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-named-'));
  const name = 'spiel \u00e9\u4e2d\u6587 2.exe';
  fs.copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'PING.EXE'), path.join(dir, name));
  const child = spawn(path.join(dir, name), ['-n', '60', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  const ended = new Promise((r) => child.once('exit', r));
  const reader = systemReader();
  try {
    await new Promise((resolve, reject) => { child.once('spawn', () => resolve(null)); child.once('error', reject); });
    assert.equal((await reader.processes(true)).get(child.pid!)?.name, name);
  } finally { reader.rest(); child.kill('SIGKILL'); await ended; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

test('Linux, for real: a program that holds 200 MB and forks takes that once, not once in each', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const child = spawn('perl', ['-e', '$| = 1; my $x = "a"; $x x= 200 * 1048576; for (1 .. 4) { if (!fork) { sleep 60; exit } } print "held\\n"; sleep 60'], { stdio: ['ignore', 'pipe', 'inherit'], detached: true });
  const reader = systemReader();
  try {
    await new Promise((r) => child.stdout.once('data', r));
    const own = sessionProcs(await reader.processes(), [{ id: 's', pid: child.pid! }], new Map()).get('s')!;
    assert.equal(own.length, 5);
    assert.ok(memoryOf(own) > 900 * MB, `each has it whole in its status: ${memoryOf(own) / MB} MB`);
    await reader.weigh!(own);
    assert.ok(memoryOf(own) > 190 * MB && memoryOf(own) < 400 * MB, `they hold 200 MB together and read ${memoryOf(own) / MB} MB`);
  } finally { process.kill(-child.pid!, 'SIGKILL'); }
});

test('Linux: the container\'s own limit and use stand for the computer\'s, and so do a service\'s; without a limit the computer\'s do', async () => {
  const all = { memBytes: 30_000 * MB, totalBytes: 64_000 * MB, cpuMs: 5_000_000, cores: 16 };
  const stat = `anon 1\nfile 2\ninactive_file ${500 * MB}\nactive_file 3\n`;
  const box = tree({ 'proc/self/cgroup': '0::/\n', 'proc/4242/stat': STAT, 'proc/4242/status': STATUS, 'cg/memory.max': `${8192 * MB}\n`, 'cg/memory.current': `${3500 * MB}\n`, 'cg/memory.stat': stat, 'cg/cpu.max': '250000 100000\n', 'cg/cpu.stat': 'usage_usec 7500000\nuser_usec 1\n' });
  const open = tree({ 'proc/self/cgroup': '0::/\n', 'cg/memory.max': 'max\n', 'cg/memory.current': `${3500 * MB}\n`, 'cg/cpu.max': 'max 100000\n', 'cg/cpu.stat': 'usage_usec 7500000\n' });
  const service = tree({ 'proc/self/cgroup': '0::/system.slice/fleet-node.service\n', 'cg/system.slice/fleet-node.service/memory.max': 'max\n', 'cg/system.slice/memory.max': `${4096 * MB}\n`, 'cg/system.slice/memory.current': `${1000 * MB}\n` });
  try {
    assert.deepEqual(limited(all, path.join(box, 'proc'), path.join(box, 'cg')), { memBytes: 3000 * MB, totalBytes: 8192 * MB, cpuMs: 7500, cores: 2.5 });
    assert.deepEqual(limited(all, path.join(open, 'proc'), path.join(open, 'cg')), all);
    assert.deepEqual(limited(all, path.join(service, 'proc'), path.join(service, 'cg')), { ...all, memBytes: 1000 * MB, totalBytes: 4096 * MB });
    assert.deepEqual(limited(all, path.join(box, 'none'), path.join(box, 'none')), all, 'no cgroup v2 here');
    assert.deepEqual([...(await linuxReader(path.join(box, 'proc')).processes()).keys()], [4242], 'folders that are no process are passed over');
    await assert.rejects(linuxReader(path.join(open, 'proc')).processes(), /nothing to read/);
  } finally { for (const d of [box, open, service]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('macOS: ps and vm_stat', () => {
  const t = psTable('    1     0     1  20480   5:02.10 Mon Jan  5 10:00:00 2026\n  512     1   512 307200 101:04.50 Mon Jan  5 11:30:07 2026    \nnot a process\n');
  assert.deepEqual([...t.keys()], [1, 512]);
  assert.deepEqual(t.get(512), { pid: 512, ppid: 1, pgid: 512, started: Date.parse('2026-01-05T11:30:07'), memBytes: 300 * MB, cpuMs: 6_064_500, endedCpuMs: 0 });
  assert.equal(cpuTimeMs('1-02:03:04'), 93_784_000);
  assert.equal(usedBytes('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:      10.\nPages wired down:      200.\nPages purgeable:      50.\n"Translation faults":      9.\nAnonymous pages:      400.\nPages stored in compressor:      999.\nPages occupied by compressor:      100.\n'), 650 * 16384);
  assert.equal(usedBytes('something else'), null);
});

test('Windows: a parent that started after its child is another process with a reused pid', () => {
  const t = processLines('0 0 0 8192 99999999\r\n700 4 1000 20971520 1500\r\n701 700 2000 1048576 15\r\n702 900 1500 1048576 0\r\n900 4 5000 1048576 0\r\n.\r\n');
  assert.deepEqual([...t.keys()], [0, 700, 701, 702, 900]);
  assert.deepEqual(t.get(701), { pid: 701, ppid: 700, pgid: 0, started: 2000, memBytes: MB, cpuMs: 15, endedCpuMs: 0 });
  assert.equal(t.get(702)!.ppid, 0);
});

test('Windows, for real: a process the system paged out takes what it took', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const child = spawn(process.execPath, ['-e', `const held = Buffer.alloc(200 * 1024 * 1024, 1); console.log('held'); setTimeout(() => held.length, 60000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const reader = systemReader();
  try {
    await new Promise((r) => child.stdout.once('data', r));
    // What Windows does to it when memory runs short: its working set is emptied. The answer is what is left in RAM.
    const trim = `$k = Add-Type -PassThru -Name Trim -Namespace Fleet -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool K32EmptyWorkingSet(IntPtr p);'; $p = Get-Process -Id ${child.pid}; [void]$k::K32EmptyWorkingSet($p.Handle); $p.Refresh(); $p.WorkingSet64`;
    const inRam = Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', trim], { encoding: 'utf8', windowsHide: true })) / MB;
    assert.ok(inRam < 100, `emptied, and ${inRam} MB are left in RAM`);
    const takes = (await reader.processes()).get(child.pid!)!.memBytes / MB;
    assert.ok(takes > 190 && takes < 400, `holds 200 MB and reads ${takes} MB`);
  } finally { reader.rest(); child.kill('SIGKILL'); }
});

test('this computer, for real: a process that holds 200 MB and keeps a core busy, with the child it started', { timeout: 150_000 }, async () => {
  const busy = `const held = Buffer.alloc(200 * 1024 * 1024, 1); const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' }); console.log(c.pid); const end = Date.now() + 120000; let from = null; process.stdin.once('data', () => { from = process.cpuUsage(); }); (function spin() { const t = Date.now() + 50; while (Date.now() < t) held[0]++; if (from) { const u = process.cpuUsage(from); if (u.user + u.system > 800000) { from = null; console.log('spent'); } } if (Date.now() < end) setImmediate(spin); else c.kill(); })();`;
  const child = spawn(process.execPath, ['-e', busy], { stdio: ['pipe', 'pipe', 'inherit'] });
  let grandchild = 0;
  const reader = systemReader();
  try {
    grandchild = Number(await new Promise((r) => child.stdout.once('data', r)));
    const session = [{ id: 's', pid: child.pid! }];
    const first = sessionProcs(await reader.processes(), session, new Map());
    const from = performance.now();
    // Until it has had 0.8 s of a core by its own count, however long a busy computer takes to give it that much.
    const spent = new Promise((r) => child.stdout.once('data', r));
    child.stdin.write('go');
    await spent;
    const second = sessionProcs(await reader.processes(), session, first);
    const own = second.get('s')!;
    assert.deepEqual(own.map((p) => p.pid).sort(), [child.pid, grandchild].sort());
    const held = own.find((p) => p.pid === child.pid)!.memBytes / MB;
    assert.ok(held > 190 && held < 400, `holds 200 MB and reads ${held} MB`);
    const passed = performance.now() - from, cpu = cpuPct(own, first.get('s')!, passed);
    // (A tenth of it is what a system that counts in ticks of 10 or 16 ms may leave out.)
    assert.ok((cpu / 100) * passed > 700 && cpu < 200, `0.8 s of a core in ${Math.round(passed)} ms reads ${cpu} %`);
    const m = await reader.machine();
    assert.ok(m.memBytes > 0 && m.memBytes < m.totalBytes && m.totalBytes <= os.totalmem() && m.cores > 0 && m.cores <= osMachine().cores, JSON.stringify(m));
  } finally {
    reader.rest();
    child.kill('SIGKILL');
    if (grandchild) try { process.kill(grandchild, 'SIGKILL'); } catch { /* gone with its parent */ }
  }
});
