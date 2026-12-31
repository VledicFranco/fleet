// Windows: one PowerShell that stays up while sessions run, or while the owner has programs looked out for (presence/), and
// asks the system itself (NtQuerySystemInformation, every process in one call) each time a line arrives. Measured with 650
// processes: 10 to 40 ms a reading after 0.5 to 0.8 s for the first, and 35 to 65 MB held; starting a PowerShell for each
// reading costs 0.5 s of CPU every time, and WMI in this one 0.2 s. It ends with the node however the node ends: its input
// closes. Memory is what a process committed for itself ("Commit size" in Task Manager's details), in RAM or paged out:
// Windows pages sessions out when it runs short, which empties their working set ("Memory" there) while they take as much as
// before.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { osMachine, QUERY_MS, type ProcUse, type ResourceReader } from './port.ts';

/**
 * SYSTEM_PROCESS_INFORMATION on 64-bit Windows, the only one Node 24 runs on: the next entry's offset at 0, creation time
 * 32, user and kernel time 40 and 48 (all in 100 ns), the program's file name (its length in bytes 56, where it stands 64), pid 80,
 * parent 88, private bytes committed (PrivatePageCount) 200. The name goes last on its line, and only where it is asked for: by the
 * lines without one workdirs/git.ts decides which processes it ends.
 */
const READ = `using System; using System.Runtime.InteropServices; using System.Text;
public static class FleetProcesses {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int kind, IntPtr to, int size, out int needed);
  static int size = 1 << 20;
  public static string Read(bool named) {
    for (;;) {
      IntPtr b = Marshal.AllocHGlobal(size);
      try {
        int needed, status = NtQuerySystemInformation(5, b, size, out needed);
        if (status == unchecked((int)0xC0000004)) { size = needed + (1 << 18); continue; }
        if (status != 0) throw new Exception("NtQuerySystemInformation answered 0x" + status.ToString("x"));
        StringBuilder s = new StringBuilder();
        for (IntPtr p = b; ; p = IntPtr.Add(p, Marshal.ReadInt32(p))) {
          s.Append(Marshal.ReadInt64(p, 80)).Append(' ').Append(Marshal.ReadInt64(p, 88)).Append(' ').Append(Marshal.ReadInt64(p, 32) / 10000)
            .Append(' ').Append(Marshal.ReadInt64(p, 200)).Append(' ').Append((Marshal.ReadInt64(p, 40) + Marshal.ReadInt64(p, 48)) / 10000);
          int letters = (ushort)Marshal.ReadInt16(p, 56) / 2;
          if (named && letters > 0) s.Append(' ').Append(Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, 64), letters).Replace('\\n', ' ').Replace('\\r', ' '));
          s.Append('\\n');
          if (Marshal.ReadInt32(p) == 0) return s.ToString();
        }
      } finally { Marshal.FreeHGlobal(b); }
    }
  }
}`;
const END = '.';
const NAMED = 'names';
/** Each line it is sent is one question. Answers go out as UTF-8 by a writer of their own: the console's code page would spoil the letters of a name. */
const SCRIPT = `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition @'\n${READ}\n'@; $out = New-Object IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object Text.UTF8Encoding($false))); $out.AutoFlush = $true; while ($null -ne ($line = [Console]::In.ReadLine())) { $out.Write([FleetProcesses]::Read($line -eq '${NAMED}') + '${END}' + [char]10) }`;

/** A moment of `Date.now()` (milliseconds from 1970) in the unit `started` is read in here: milliseconds from 1601, as Windows counts. */
export const windowsStarted = (epochMs: number) => epochMs + 11_644_473_600_000;

/** "pid parent started private-bytes cpu-ms" a line, and behind that the program's name where it was asked for. A parent that started after its child is another process with a reused pid. */
export function processLines(out: string): Map<number, ProcUse> {
  const table = new Map<number, ProcUse>();
  for (const line of out.split('\n')) {
    const parts = line.trim().split(' ');
    const [pid, ppid, started, memBytes, cpuMs] = parts.slice(0, 5).map(Number);
    const name = parts.slice(5).join(' ');
    if (Number.isFinite(cpuMs)) table.set(pid, { pid, ppid, pgid: 0, started, memBytes, cpuMs, endedCpuMs: 0, ...(name ? { name } : {}) });
  }
  for (const p of table.values()) if ((table.get(p.ppid)?.started ?? 0) > p.started) p.ppid = 0;
  return table;
}

/** The running PowerShell, and who waits for its answer. */
interface Helper { ask(named: boolean): Promise<string>; end(): void }

function startHelper(gone: () => void): Helper {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  // Only what PowerShell and its compiler need: the node's environment holds its token.
  const child = spawn(path.win32.join(root, 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    env: { SystemRoot: root, TEMP: process.env.TEMP, TMP: process.env.TMP }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let out = '';
  let said = '';
  let waiting: { resolve(s: string): void; reject(e: Error): void; timer: NodeJS.Timeout } | null = null;
  const settle = (e: Error | null, s = '') => {
    const w = waiting;
    waiting = null;
    if (!w) return;
    clearTimeout(w.timer);
    if (e) w.reject(e); else w.resolve(s);
  };
  const end = (why: Error) => { gone(); settle(why); child.stdin.destroy(); child.kill(); };
  child.on('error', end);
  child.on('exit', (code) => end(new Error(`PowerShell ended (${code}): ${said.trim().split('\n')[0] || 'it said nothing'}`)));
  child.stdin.on('error', () => { /* its exit says why */ });
  child.stderr.setEncoding('utf8').on('data', (d: string) => { said = (said + d).slice(0, 2000); });
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    out += d;
    if (!out.endsWith(`\n${END}\n`)) return;
    const answer = out;
    out = '';
    settle(null, answer);
  });
  child.unref();
  return {
    ask: (named) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => end(new Error(`no answer in ${QUERY_MS / 1000} s`)), QUERY_MS);
      waiting = { resolve, reject, timer };
      child.stdin.write(`${named ? NAMED : ''}\n`);
    }),
    end: () => end(new Error('not asked any more')),
  };
}

export function windowsReader(): ResourceReader {
  let helper: Helper | null = null;
  return {
    async processes(named = false) {
      if (!helper) { const h = startHelper(() => { if (helper === h) helper = null; }); helper = h; }
      return processLines(await helper.ask(named));
    },
    async machine() { return osMachine(); },
    rest() { helper?.end(); },
  };
}
