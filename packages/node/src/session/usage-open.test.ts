// The owner opened Claude Code's `/usage` page in an ordinary session (USAGE-PANEL): it stands in the place of the prompt box, its footer below the terminal's last row, and nothing is typed there
// by anybody but at the terminal. Drawn as 2.1.358 drew it, cut to this terminal's 30 rows, under an answer that quotes a prompt box and a limit notice. On a PTY that is none.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { BOX, read, rule, typed, type Typed } from './typed.testkit.ts';

const TASK = 'build the login page', OPEN = 'It shows its settings and usage page in the place of its prompt box: close that first, with esc, in its terminal';
const QUOTES = ['⏺ Its screen was:', `  ${rule}`, '  ❯ ', `  ${rule}`, '    ? for shortcuts', "  ⎿ \u00a0You've hit your weekly limit · resets Dec 16 at 10pm", ''];
const PAGE = [
  '  Settings  Status   Config   Usage   Stats', '', '', '  Current week (all models) · Up to 2x', '  ███┃██████████████████▌                            42% used', '  Resets Jan 5, 2027, 9pm (Etc/UTC) · day 3 of 7',
  '  Up to 2x usage until Jan 3, 4pm PT · Terms apply: clau.de/2x-terms', '', '  Current week (Fable)', '  ███┃█████████████▌                                 31% used', '  Resets Jan 5, 2027, 9pm (Etc/UTC)', '',
  "  What's contributing to your usage?", '  Approximate · sessions on this computer only', '', '  ✻ Scanning local sessions…', '', '  Usage credits', '  Session', '  Estimated cost:         $0.0000',
];
const SCREEN = [...QUOTES, '▔'.repeat(100), ...PAGE].slice(0, 30).join('\r\n');
const draws = async (w: Typed, screen: string) => { w.draw(screen); await read(w); };
const settle = <T>(p: Promise<T>) => p.then((v) => v, (e: Error) => e.message);

test('USAGE-PANEL 1: it is at rest and asks nothing, and nobody\'s words go in while the page stands: the owner\'s, the supervisor\'s, a note\'s, nor Fleet\'s own; once it is closed they do', async (t) => {
  const w = typed(t, true);
  await draws(w, SCREEN);
  assert.deepEqual([w.s.lastClass?.usagePanel, w.s.lastClass?.box, w.s.lastClass?.limit], [true, false, null]);
  await sleep(60_000);
  assert.deepEqual([w.s.info.state, w.s.info.gate ?? null, w.s.info.limitHit ?? null], ['idle', null, null]);
  assert.equal(await settle(w.s.submit(TASK)), OPEN);
  assert.equal(await settle(w.s.submit(TASK, { alone: true, wait: false })), OPEN, 'a retry of Fleet\'s');
  for (const alone of [true, false]) assert.equal(await settle(w.s.submit(TASK, { emptyBox: true, alone, wait: false })), 'its prompt box is not drawn', alone ? 'a brief of Fleet\'s' : 'a note of Fleet\'s');
  assert.match(String(await settle(w.s.submit(TASK, { hers: true, wait: false }))), /^It shows no prompt box that Fleet can see/);
  assert.match(String(await settle(w.s.hers.type('x'))), /^It shows no prompt box that Fleet can see/);
  assert.deepEqual(w.written, []);
  await draws(w, BOX);
  assert.deepEqual(await w.s.submit(TASK), { accepted: true });
  assert.deepEqual(w.written, [bracketedPaste(TASK), KEYS.enter]);
});

test('USAGE-PANEL 1: words that were pasted as the page opened get no Enter before it is closed', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  const sent = w.s.submit(TASK);
  while (!w.written.length) await sleep(10);
  w.draw(SCREEN);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  await sleep(60_000);
  assert.equal(w.enters(), 0);
  await draws(w, BOX.replace('❯ ', `❯ ${TASK}`));
  await sleep(1000);
  assert.equal(w.enters(), 1);
});
