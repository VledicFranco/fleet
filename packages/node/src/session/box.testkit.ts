// Claude Code as far as its prompt box goes, on a PTY that is none, for the tests of what a note of Fleet's and a prompt beside it do
// (note.test.ts, beside-note.test.ts): a ManagedSession read through the real mirror and classifier, off screens drawn as Claude Code draws
// them. A box line is written `‹dim›`, `«inverse»`, `‡grey, not dim‡` (the colour 2.1.353 draws its hint in), `†` another colour (a theme's
// for what is typed), `^` where the cursor stands. As 2.1.353 drew it on Windows (docs/spikes/tui-web/results/2026-12-20-box-windows): the
// cursor hidden, the caret an inverse cell, an empty box nothing but that caret.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { ManagedSession } from './managed-session.ts';
import { dialog, host, info, until } from './typed.testkit.ts';

export const NOTE = '[Fleet] Release b0b0 is live.';
export const rule = (name = '') => (name ? `── ${name} ${'─'.repeat(50)}` : '─'.repeat(60));

/** A box's lines in markup as the terminal gets them, and where its caret stands, from the box's first line (null: they have none). */
function ansi(line: string): { data: string; caret: { row: number; col: number } | null } {
  let data = '', row = 0, col = 0, caret: { row: number; col: number } | null = null, coloured = false;
  const codes: Record<string, string> = { '‹': '\x1b[2m', '›': '\x1b[22m', '«': '\x1b[7m', '»': '\x1b[27m' };
  const colours: Record<string, string> = { '‡': '\x1b[38;2;168;168;168m', '†': '\x1b[38;2;215;119;87m' };
  for (const ch of line) {
    if (codes[ch]) data += codes[ch];
    else if (colours[ch]) data += (coloured = !coloured) ? colours[ch] : '\x1b[39m';
    else if (ch === '^') caret = { row, col };
    else { data += ch; if (ch === '\n') row++; else col = ch === '\r' ? 0 : col + 1; }
  }
  return { data, caret };
}

/**
 * Claude Code as far as the box goes, on a PTY that is none: it reads its terminal when its loop is free, here 20 ms after the first key
 * waits, and all that came meanwhile in one chunk, as a PTY hands it over; keys show `echoMs` after they come, as a loaded machine shows
 * them; a paste goes into the box; an Enter read alone sends what stands there (UserPromptSubmit, then Stop) or answers the open question,
 * and one read with other keys is a new line among them, as Claude Code takes a chunk of text for a paste (docs/spikes/tui-web: "text\r"
 * in one chunk). Each prompt it took is in `prompts`, so two that went in as one are seen. Unless told what to show, it draws the box as
 * 2.1.353 did: the cursor hidden, the caret an inverse blank behind what stands in it. With `queue`, what is sent while it works waits in
 * its queue (`turn` begins a turn of its own, `endTurn` ends it), its empty box drawn with Claude Code's hint that a message waits there
 * (`Press up to edit queued messages`, drawn as 2.1.353 draws a hint: its first letter under the caret, the rest grey), and all that waited
 * goes in as one prompt, one per line, as its turn ends, which draws the box again.
 * `exits` ends it by itself (a crash, /exit), and what stood in its box, its queue or its dialogs goes with it; `s.start` starts it again.
 */
export function claude(t: { after(f: () => void): void }, opts: { echoMs?: number; cursor?: 'shown' | 'hidden'; footer?: string; queue?: true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-note-'));
  const written: string[] = [], prompts: string[] = [], events: Array<{ kind: string; data: object }> = [];
  let print = (_: string) => {}, box = '', fixed: string | null = null, top = rule(), pasted: (() => void) | null = null, answered: (() => void) | null = null, step = '';
  /** The questions open, the first one's dialog on the screen. */
  const asked: Array<{ call: object; screen: string }> = [];
  /** It works on a turn (`queue` alone), and what waits for that turn to end. */
  let working = false;
  const queued: string[] = [];
  let exited = (_: { exitCode: number }) => {};
  /** It takes a prompt: a turn that ends 50 ms later, but one the test begins (`turn`), which ends when the test says. */
  const take = (prompt: string, own = true) => {
    prompts.push(prompt);
    hook('UserPromptSubmit', { prompt });
    if (opts.queue) working = true;
    if (own) setTimeout(stop, 50);
  };
  const stop = () => {
    working = false;
    hook('Stop', { last_assistant_message: 'done' });
    if (queued.length) { take(queued.splice(0).join('\n')); draw(); }
  };
  const show = (line: string, hidden = opts.cursor === 'hidden') => {
    const { data, caret } = ansi(line);
    const cursor = hidden ? '\x1b[?25l' : `\x1b[?25h${caret === null ? '\x1b[6;1H' : `\x1b[${3 + caret.row};${caret.col + 1}H`}`;
    print(`\x1b[2J\x1b[H⏺ Done.\r\n${top}\r\n${data}\r\n${rule()}\r\n${opts.footer ?? '  ? for shortcuts'}${cursor}`);
  };
  const draw = () => {
    if (asked.length) print(`\x1b[2J\x1b[H${asked[0].screen}`);
    else if (fixed !== null) show(fixed);
    else if (!box && queued.length) show('❯ «P»‡ress up to edit queued messages‡', true);
    else show(`❯ ${box.replaceAll('\n', '\r\n  ')}« »`, true);
  };
  /** How often it is to draw its box again. */
  let undrawn = 0;
  const later = () => { undrawn++; setTimeout(() => { undrawn--; draw(); }, opts.echoMs ?? 300); };
  const hook = (name: string, more: object = {}) => s.handleHook({ hook_event_name: name, ...more });
  /** One key, a paste, or a run of text read at once. */
  const key = (d: string) => {
    fixed = null;
    if (asked.length) {
      if (d !== KEYS.enter && !/^\d$/.test(d)) return;
      const { call } = asked.shift()!;
      draw();
      hook('PostToolUse', call);
      if (!asked.length) hook('Stop', { last_assistant_message: 'done' });
      const then = answered;
      answered = null;
      then?.();
      return;
    }
    if (d.startsWith('\x1b[200~')) { box += d.slice(6, -6); later(); const then = pasted; pasted = null; then?.(); return; }
    if (d === KEYS.enter) {
      if (box.trim()) { if (working) queued.push(box); else take(box); box = ''; }
      later();
      return;
    }
    if (d.startsWith('\x1b')) { later(); return; } // an Esc, an arrow, the mouse, focus: nothing written
    if (/^\x7f+$/.test(d)) { box = box.slice(0, -d.length); later(); return; }
    if (d === KEYS['ctrl-c']) { box = ''; later(); return; } // «emptied by ctrl+c», as recorded; what it brings back of a queue the test draws
    box += d.replaceAll('\r', '\n');
    later();
  };
  const read = (chunk: string) => { for (const [d] of chunk.matchAll(/\x1b\[200~[^]*?\x1b\[201~|\x1b\[[0-9;?<>]*[ -/]*[@-~]|\x1b|[^\x1b]+/g)) key(d); };
  const spawner = () => ({
    pid: 2 ** 30, exit: null, resize: () => {}, kill: () => {}, onExit: (f: typeof exited) => { exited = f; return () => {}; },
    onData: (f: typeof print) => { print = f; },
    write: (d: string) => {
      written.push(d);
      if (!step) setTimeout(() => { const chunk = step; step = ''; read(chunk); }, 20);
      step += d;
    },
  });
  const s = new ManagedSession({ ...host(dir, process.execPath, []), spawner: spawner as never, event: (_, kind, data) => { events.push({ kind, data }); } }, info(dir));
  s.start(false);
  t.after(() => { s.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  hook('SessionStart');
  draw();
  return {
    s, written, prompts, events, hook,
    /** Claude Code draws this box line, whatever stands in its model, until the next key. */
    shows: (line: string, name = '') => { fixed = line; top = rule(name); draw(); },
    /** It asks for a permission, in the place of the box (behind the question open, if one is). */
    asks: (call: object, question = 'Do you want to proceed?') => { asked.push({ call, screen: dialog(question) }); hook('PermissionRequest', call); draw(); },
    note: () => s.submit(NOTE, { emptyBox: true }),
    /** Runs `f` once a paste has come, in the same step. */
    whenPasted: (f: () => void) => { pasted = f; },
    /** Runs `f` once a key answered a question, in the same step: its dialog gone, its hooks sent. */
    whenAnswered: (f: () => void) => { answered = f; },
    /** Idle, its box drawn as it is: on a busy computer its turn can end before that, with what was typed still on the screen. */
    idle: () => until(() => !undrawn && s.info.state === 'idle' && s.lastClass?.box === true),
    /** A turn begins that the box did not start (a background agent's report), until `endTurn`. */
    turn: (prompt: string) => take(prompt, false),
    endTurn: () => stop(),
    queued: () => [...queued],
    exits: () => { box = ''; fixed = null; working = false; queued.splice(0); asked.splice(0); exited({ exitCode: 1 }); },
  };
}

/** How many times the note was pasted. */
export const typedIn = (c: { written: string[] }) => c.written.filter((w) => w === bracketedPaste(NOTE)).length;
