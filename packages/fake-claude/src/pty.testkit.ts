// The self-test's stand-in node for fake-claude: a hook receiver on a free port, the settings that point a session's
// hooks at it, a seeded config folder, and a driver that runs fake-claude in a real PTY read by a headless xterm, exactly
// as the fleet node does. fake-claude.test.ts and context.test.ts use it; each test file gets its own receiver.
import { after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fakeClaudeBin } from './index.ts';

const require = createRequire(import.meta.url);
const pty = require('node-pty') as typeof import('node-pty');
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Every temp folder is named fleet-… (what /auto-close sweeps) and removed when the tests of the file that uses this end.
const made: string[] = [];
export const tmp = (p: string) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `fleet-${p}`))); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// ---- hook receiver -----------------------------------------------------------------------
type Hook = { url: string; auth?: string; body: any };
const hooks: Hook[] = [];
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    hooks.push({ url: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(b || '{}') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port as number;
after(() => server.close());

const HTTP_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd', 'MessageDisplay', 'PostToolBatch'];
export function settingsFor(tag: string, extra: Record<string, unknown> = {}) {
  const s: any = { hooks: {}, ...extra };
  for (const ev of HTTP_EVENTS) s.hooks[ev] = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook/${tag}`, headers: { Authorization: `Bearer ${tag}` } }] }];
  return s;
}
export const hooksFor = (tag: string, ev?: string) => hooks.filter((h) => h.url === `/hook/${tag}` && (!ev || h.body.hook_event_name === ev));

export function seed(configDir: string, cwd: string, usage?: { weekPct: number; sessionPct: number; refused?: true }) {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, '.fake-onboarded'), 'x');
  fs.writeFileSync(path.join(configDir, '.fake-credentials.json'), '{"fake":true}');
  fs.writeFileSync(path.join(configDir, '.fake-trusted.json'), JSON.stringify([cwd]));
  if (usage) fs.writeFileSync(path.join(configDir, '.fake-usage.json'), JSON.stringify(usage));
}

// ---- PTY driver ----------------------------------------------------------------------------
/** A wait of `ms` in looks 10 ms apart, not by the clock: a busy computer holds the looks up as it holds fake-claude up. */
const looks = (ms: number) => ms / 10;
/** What a wait gives before it says that nothing comes: it only ends a hang. (6 s were too few for a hook, a process of its own, on one core that two dozen test files shared.) */
const HANG_MS = 60_000;
/**
 * The main view's last line in the default mode (in another mode its line stands in the footer's place, render.mjs:115):
 * its footer alone on its line (the agent view's ends in the same words). fake-claude clears the screen and draws it whole
 * each time, but the terminal may get a draw late or in parts: a test waits for the last line of the screen it reads, never
 * for a line above what it reads next, nor only for a hook or an exit, which come another way.
 */
export const MAIN = /^ {2}\? for shortcuts$/m;
export function start(opts: { args?: string[]; cwd: string; configDir: string; env?: Record<string, string> }) {
  const cols = 110, rows = 32;
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  const p = pty.spawn(process.execPath, [fakeClaudeBin, ...(opts.args ?? [])], {
    name: 'xterm-256color', cols, rows, cwd: opts.cwd,
    env: { ...process.env, CLAUDE_CONFIG_DIR: opts.configDir, FAKE_CLAUDE_DELAY_MS: '60', ...(opts.env ?? {}) } as Record<string, string>,
  });
  let exit: { exitCode: number } | null = null;
  let raw = '';
  p.onData((d) => { raw += d; term.write(d); });
  p.onExit((e) => { exit = e; });
  const screen = () => {
    const b = term.buffer.active;
    const out: string[] = [];
    for (let i = 0; i < term.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? '');
    return out.join('\n');
  };
  const waitFor = async (re: RegExp, timeout = HANG_MS) => {
    for (let n = 0; n < looks(timeout); n++) { if (re.test(screen())) return; await sleep(10); }
    throw new Error(`timeout waiting for ${re}\n----- screen -----\n${screen()}`);
  };
  const waitExit = async (timeout = HANG_MS) => {
    for (let n = 0; !exit && n < looks(timeout); n++) await sleep(10);
    return exit;
  };
  /**
   * Types, and gives fake-claude 80 ms to read it: what comes next is then a key of its own. Words, one key or a paste, are
   * waited for until it drew them: an Enter it reads in one chunk with them is a line break (docs/spikes/tui-web).
   */
  const type = async (s: string) => {
    const drawn = raw.length;
    p.write(s);
    await sleep(80);
    if (/^([^\x1b\r]{2}|\x1b\[200~)/.test(s)) for (let n = 0; raw.length === drawn && n < looks(HANG_MS); n++) await sleep(10);
  };
  const kill = async () => { if (!exit) { p.kill('SIGHUP'); await waitExit(); } };
  return { p, term, screen, waitFor, waitExit, type, kill, raw: () => raw };
}
export async function waitHook(tag: string, ev: string, n = 1, timeout = HANG_MS) {
  for (let i = 0; i < looks(timeout); i++) { if (hooksFor(tag, ev).length >= n) return hooksFor(tag, ev); await sleep(10); }
  throw new Error(`timeout waiting for hook ${ev} x${n} (${tag}); got ${hooksFor(tag).map((h) => h.body.hook_event_name).join(',')}`);
}
