import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TerminalMirror, nodePtySpawner, stopPty } from './index.ts';

test('mirror numbers chunks, snapshots and reads text (alt screen included)', async () => {
  const m = new TerminalMirror(40, 6);
  m.write('hello\r\n');
  m.write('\x1b[?1049h\x1b[H\x1b[2Jalt screen ❯ ok');
  const snap = await m.snapshot();
  assert.equal(snap.seq, 2);
  assert.equal(m.screenText().split('\n')[0], 'alt screen ❯ ok');
  // a fresh mirror hydrated from the snapshot shows the same screen
  const m2 = new TerminalMirror(40, 6);
  m2.write(snap.data);
  await m2.flush();
  assert.equal(m2.screenText(), m.screenText());
  assert.deepEqual(m.since(1)?.map((c) => c.seq), [2]);
  m.dispose(); m2.dispose();
});

test('ring trims but reports gaps', () => {
  const m = new TerminalMirror(20, 5, { maxRingBytes: 10 });
  for (let i = 0; i < 10; i++) m.write('xxxxx');
  assert.equal(m.since(0), null);
  assert.ok(m.since(9)!.length === 1);
  m.dispose();
});

test('node-pty spawns, mirrors and stops a process', async () => {
  const p = nodePtySpawner({ file: '/bin/sh', args: ['-c', 'printf "pty-ok\\n"; sleep 30'], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 40, rows: 5 });
  const m = new TerminalMirror(40, 5);
  p.onData((d) => m.write(d));
  // Wait for the output itself, not a fixed second: a loaded machine can take longer to start a pty, and the mirror
  // parses asynchronously, so each look flushes first (screenText alone can miss bytes already received).
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await m.flush();
    if (m.screenText().includes('pty-ok')) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.match(m.screenText(), /pty-ok/);
  const exit = await stopPty(p, 1000);
  assert.ok(exit);
  m.dispose();
});

test('the screen as drawn: which cells are dim or inverse, where the cursor stands and whether it is shown, and a frame half drawn', async () => {
  const m = new TerminalMirror(20, 4);
  m.write('\x1b[H❯ \x1b[7mT\x1b[27m\x1b[2mry it\x1b[22m words\x1b[1;3H');
  await m.flush();
  const d = m.drawn();
  const row = d.rows[0].slice(0, 13).map((c) => `${c.ch}${c.dim ? 'd' : ''}${c.inverse ? 'i' : ''}`);
  assert.deepEqual(row, ['❯', ' ', 'Ti', 'rd', 'yd', ' d', 'id', 'td', ' ', 'w', 'o', 'r', 'd']);
  assert.deepEqual([d.rows.length, d.rows[3].length, d.cursor, d.drawing], [4, 20, { row: 0, col: 2, visible: true }, false]);
  m.write('\x1b[?25l');
  await m.flush();
  assert.equal(m.drawn().cursor.visible, false);
  m.write('\x1b[?1049h\x1b[?25h\x1b[?2026h');
  await m.flush();
  assert.deepEqual([m.drawn().cursor.visible, m.drawn().drawing], [true, true]);
  m.write('\x1b[?2026l\x1b[?25l\x1bc');
  await m.flush();
  assert.deepEqual([m.drawn().cursor.visible, m.drawn().drawing], [true, false], 'a full reset shows the cursor again');
  m.dispose();
});

test('the colour of each cell: the terminal\'s own, one of its palette, or one of 24 bits; read from bytes Claude Code 2.1.353 wrote', async () => {
  const m = new TerminalMirror(120, 5);
  // Verbatim from a run on Windows (docs/spikes/tui-web/results/2026-12-20-box-windows, run 2, event 105): the box of the agent view.
  m.write(`\x1b[K\x1b[2m\r\n${'─'.repeat(120)}\x1b[38;2;168;168;168m\x1b[22m❯ \x1b[m\x1b[7md\x1b[38;2;168;168;168m\x1b[27mescribe a task for a new session\x1b[K\x1b[m\x1b[2m\r\n${'─'.repeat(120)}\x1b[22m  \x1b[38;2;168;168;168menter to return · space to reply · ctrl+x to remove · ? for shortcuts\x1b[K\x1b[49C`);
  m.write('\x1b[5;1H\x1b[38;5;245mp\x1b[39mq');
  await m.flush();
  const d = m.drawn(), cell = (row: number, col: number) => d.rows[row][col];
  assert.deepEqual(cell(1, 0), { ch: '─', dim: true, inverse: false, fg: '' }, 'its rules are dim');
  assert.deepEqual([cell(2, 0), cell(2, 2), cell(2, 3)], [
    { ch: '❯', dim: false, inverse: false, fg: '#a8a8a8' },
    { ch: 'd', dim: false, inverse: true, fg: '' },
    { ch: 'e', dim: false, inverse: false, fg: '#a8a8a8' },
  ], 'its hint: the first letter inverse, the rest grey, not dim');
  assert.deepEqual([cell(4, 0).fg, cell(4, 1).fg], ['p245', '']);
  m.dispose();
});
