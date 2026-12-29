// A ManagedSession on a PTY that is none: the test draws its screens and sends its hooks, and reads what was typed into it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEYS, type SessionInfo } from '@fleet/protocol';
import type { PtyOptions } from '@fleet/terminal';
import { sleep } from '../util.ts';
import { ManagedSession, type SessionHost } from './managed-session.ts';

export function host(dir: string, claudeBin: string, spawned: PtyOptions[]): SessionHost {
  return {
    claudeBin,
    dataDir: dir,
    hookBaseUrl: () => 'http://127.0.0.1:1',
    spawner: (o) => { spawned.push(o); throw new Error('stub spawner'); },
    configDirFor: () => path.join(dir, 'account'),
    chainStatuslineFor: () => null,
    loginFor: () => ({ account: 'main', email: null }),
    changed: () => {}, event: () => {}, hubReadsWhole: () => false, usage: () => {}, limit: () => {}, exited: () => {}, again: () => false,
    launch: (x) => ({ mcpConfig: x.mcpConfig, appendSystemPrompt: x.appendSystemPrompt, allowedTools: x.allowedTools, env: {} }),
  };
}

export const info = (cwd: string): SessionInfo => ({
  id: '00000000-0000-4000-8000-000000000001', nodeId: 'n', accountId: 'a', name: 'w', cwd, role: 'worker', state: 'spawning',
  createdAt: '', updatedAt: '', cols: 100, rows: 30, autoRotate: false, grant: 'observe',
});

export const rule = '─'.repeat(60), BOX = `${rule}\r\n❯ \r\n${rule}\r\n  ? for shortcuts`;
/** An offer of Claude Code's own that stands over the prompt box, laid out as 2.1.358 drew one once a turn had ended; its words are made up. */
export const OVER = `⏺ Done.\r\n\r\n✻ Baked for 3s\r\n\r\n${rule}\r\n  Shorter answers on a small screen?\r\n\r\n  Claude can keep what it says short there. Takes about a minute.\r\n\r\n  ❯ 1. Yes\r\n    2. Not now\r\n    3. Don't show again\r\n\r\n  enter to confirm · esc to cancel\r\n${BOX}`;
/** A screen (BOX, OVER) with words in its prompt box. */
export const holds = (words: string, screen = BOX) => screen.replace(/❯ (?=\r\n─)/, `❯ ${words}`);
/** The dialog as Claude Code draws it, where the prompt box was. */
export const dialog = (question: string, title = 'Bash command') => `${rule}\r\n ${title}\r\n ${question}\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n esc to cancel`;
/** One with all its parts: its title, what it asks about right under it, what it frames, its question and its options. */
export const whole = (title: string, own: string, framed: string, question: string, options: string[]) => [
  rule, ` ${title}`, ...(own ? ['', ...own.split('\n').map((l) => `   ${l}`)] : []), ...(framed ? ['╌'.repeat(60), ...framed.split('\n').map((l) => ` ${l}`), '╌'.repeat(60)] : []),
  '', ` ${question}`, ...options.map((o, i) => `${i ? '  ' : ' ❯'} ${i + 1}. ${o}`), '', ' esc to cancel',
].join('\r\n');
const ONCE = ['Yes', 'Yes, and don’t ask again for: npm', 'No'];
export const runs = (command: string, description = 'Runs it') => whole('Bash command', `${command}\n${description}`, '', 'Do you want to proceed?', ONCE);
export const uses = (tool: string) => whole('Tool use', tool, '', 'Do you want to proceed?', ONCE);
/** What the sandbox asks by itself, as 2.1.341 draws it: no hook tells of it. `count`: what waits beside it, such as «1 of 2». */
export const connects = (host: string, count = '') => [rule, ` Network request outside of sandbox${count && count.padStart(25)}`, '', '╌'.repeat(60), ` Host: ${host}`, '╌'.repeat(60), '', ' Do you want to allow this connection?',
  ' ❯ 1. Yes', `   2. Yes, and don't ask again for ${host}`, '   3. No, and tell Claude what to do differently', '', ' enter to confirm · esc to cancel'].join('\r\n');
export const CONNECTS = connects('example.com');
/** The end of a dialog that is taller than the screen: its question and what is below it, or more. */
export const tall = (screen: string, lines = 7) => screen.split('\r\n').slice(-lines).join('\r\n');
export const creates = (file: string, content: string) => whole('Create file', file, content, `Do you want to create ${file}?`, ['Yes', 'Yes, allow all edits during this session (shift+tab)', 'No']);
export const plans = (plan: string) => whole('Ready to code?', "Here is Claude's plan:", plan, 'Would you like to proceed?', ['Yes, and use auto mode', 'Yes, manually approve edits', 'No, keep planning']);
export const PLAN = dialog('Would you like to proceed?').replace('1. Yes', '1. Yes, and use auto mode');
/**
 * Waits until `what` holds, `ms` long, looking every 20 ms. A look counts 40 ms at most: a busy computer looks later and waits longer, a
 * calm one still misses what comes late.
 */
export const until = async (what: () => boolean, ms = 3000) => {
  for (let waited = 0, last = performance.now(); waited < ms && !what();) {
    await sleep(20);
    const now = performance.now();
    waited += Math.min(now - last, 40);
    last = now;
  }
};

/**
 * A session on a PTY that writes down what it is given (`written`, for every process it had) and draws what the test says. A dialog goes by
 * a digit it offers or Esc, and by no other key; `echo` shows a paste in its prompt box and takes an Enter, as Claude Code does. `saved` and `past` (the limits
 * it had gone on after): what the node had written down of it, where this is its start after a restart of the node.
 */
export function typed(t: { after(f: () => void): void }, echo = false, saved: Partial<SessionInfo> = {}, past?: readonly string[], more: Partial<SessionHost> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const written: string[] = [], events: Array<{ kind: string; data: Record<string, unknown> }> = [];
  let print = (_: string) => {}, offered: string[] = [];
  const draw = (screen: string) => {
    offered = [...screen.matchAll(/^[ ❯]*(\d)\. /gm)].map((m) => m[1]);
    print(`\x1b[2J\x1b[H${screen}`);
  };
  const spawner = () => {
    let exited = (_: { exitCode: number }) => {}, exit: { exitCode: number } | null = null, box = '', images = 0;
    return {
      pid: 2 ** 30, get exit() { return exit; }, resize: () => {},
      write: (d: string) => {
        written.push(d);
        if (offered.includes(d) || (offered.length && d === KEYS.esc)) draw(BOX);
        if (!echo || !/^(\r|\x1b\[200~)/.test(d)) return;
        if (d === KEYS.enter) { hook('UserPromptSubmit', { prompt: box.trim() }); if (box.startsWith('[Image')) { box = ''; draw(BOX); } }
        else {
          const text = d.slice(6, -6), files = text.split('\n');
          // As Claude Code does: a paste whose every line is the path of a picture that is there puts each in the box by its number; what is pasted next stands behind them.
          box = files.every((f) => /\.(png|jpg|gif|webp)$/.test(f) && fs.existsSync(f)) ? files.map(() => `[Image #${++images}] `).join('') : box.startsWith('[Image') ? box + text : text;
          draw(BOX.replace('❯ ', `❯ ${box.replaceAll('\n', '\r\n  ')}`));
        }
      },
      onData: (f: typeof print) => { print = f; }, onExit: (f: typeof exited) => { const was = exited; exited = (e) => { was(e); f(e); }; return () => {}; },
      kill: () => { if (!exit) { exit = { exitCode: 0 }; exited(exit); } },
    };
  };
  const s = new ManagedSession({ ...host(dir, process.execPath, []), spawner: spawner as never, event: (_, kind, data) => { events.push({ kind, data }); }, ...more }, { ...info(dir), ...saved }, {}, past);
  s.start(Object.keys(saved).length > 0);
  t.after(() => { s.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  const hook = (name: string, more: object = {}) => s.handleHook({ hook_event_name: name, ...more });
  hook('SessionStart');
  return { s, written, events, hook, draw, enters: () => written.filter((w) => w === KEYS.enter).length };
}
/** A command's hook, with the description its dialog draws (runs): Claude Code draws the one it was given. '' for none. */
export const bash = (command: string, description = 'Runs it') => ({ tool_name: 'Bash', tool_input: description ? { command, description } : { command } });
export const search = (query: string) => ({ tool_name: 'WebSearch', tool_input: { query } });
export const searches = (query: string) => uses(`Web Search("${query}")`);
export const PAY = { tool_name: 'mcp__bank__pay', tool_input: { to: 'Ana' } };
export const ASKS = { tool_name: 'Write', tool_input: { file_path: 'x.txt' } };
export const RM = bash('rm -rf build');
export const PLANNED = { tool_name: 'ExitPlanMode', tool_input: { plan: '1. Fill the table' } };

/**
 * Runs `f` with the time of day standing still: what comes after what is then all that counts, on a computer so busy that the moment a rule
 * gives would be over. Only in a test that no other one runs beside.
 */
export async function stopped(f: () => Promise<void>): Promise<void> {
  const real = Date.now, at = real();
  Date.now = () => at;
  try { await f(); } finally { Date.now = real; }
}
const shifted = (ms: number) => (f: () => void): void => { const real = Date.now; Date.now = () => real() + ms; try { f(); } finally { Date.now = real; } };
/** As if it had happened a while ago. */
export const longAgo = shifted(-60_000);
/** Its terminal has another size, as if from a minute on: the 3 s in which its dialog is drawn anew are then not over before a busy computer looks. */
export const resized = (w: Typed, rows: number) => shifted(60_000)(() => w.s.resize(100, rows));

export type Typed = ReturnType<typeof typed>;
/** What it is asked, as its card has it. */
export const card = (w: Typed) => [w.s.info.state, w.s.info.pendingPermission?.summary ?? null];
export const asks = (w: Typed, summary: string) => until(() => w.s.info.pendingPermission?.summary === summary);
/** As the page does it: the answer names the question on the card. */
export const answer = (w: Typed, choice: number) => w.s.answerPermission(choice, w.s.info.pendingPermission!);
export const menu = (w: Typed) => until(() => w.s.lastClass?.menu === true);
/** Once the session has read its screen as the test last drew it: 120 ms later, and on a busy computer whenever it comes to it. */
export async function read(w: Typed): Promise<void> {
  await w.s.screen();
  const was = w.s.lastClass;
  await until(() => w.s.lastClass !== was);
}
/**
 * Once the next words of Fleet's are pasted: what the test does then comes before their Enter, 250 ms behind them, on any computer (one
 * process: a busy one runs both late, in their order). A time counted from the submit can end before the paste.
 */
export const pasted = (w: Typed) => { const n = w.written.length; return until(() => w.written.length > n); };
