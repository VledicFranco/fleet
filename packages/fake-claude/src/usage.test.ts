// The `/usage` page of 2.1.358 and what else can stand in its place (src/tui/usage.mjs): the ways that `.fake-usage.json` asks for. The page of 2.1.341: fake-claude.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MAIN, seed, sleep, start, tmp } from './pty.testkit.ts';

/** fake-claude at its prompt on a terminal of 110 columns and 32 rows, `/usage` typed. */
async function usage(t: { after(f: () => Promise<void>): void }, asks: object, rows = 32) {
  const configDir = tmp('fc-usage-'), cwd = tmp('fc-usagecwd-');
  seed(configDir, cwd);
  fs.writeFileSync(path.join(configDir, '.fake-usage.json'), JSON.stringify({ weekPct: 42, sessionPct: 7, ...asks }));
  const s = start({ cwd, configDir });
  t.after(s.kill);
  await s.waitFor(MAIN);
  s.term.resize(110, rows);
  s.p.resize(110, rows);
  await s.type('/usage');
  await s.type('\r');
  return s;
}

test('USAGE-PANEL: the tall page shows an older figure first and then the one asked for, goes on scanning, and has its footer below the last row; on a higher terminal it is there; esc closes', async (t) => {
  const s = await usage(t, { tall: true });
  await s.waitFor(/ {2}Refreshing usage…/);
  assert.match(s.screen(), / 41% used/);
  await s.waitFor(/ 42% used/);
  await s.waitFor(/Current week \(Fable\)/);
  const signs = new Set<string>();
  for (let n = 0; n < 400 && signs.size < 3; n++) { const sign = / {2}(\S) Scanning local sessions…/.exec(s.screen())?.[1]; if (sign) signs.add(sign); await sleep(10); }
  assert.ok(signs.size > 2, 'it is drawn again and again');
  assert.doesNotMatch(s.screen(), /to switch|Refreshing/);
  assert.match(s.screen(), /^\n {2}✉ You've got mail/, 'cut at the foot, never at the head');
  s.term.resize(110, 100);
  s.p.resize(110, 100);
  await s.waitFor(/←\/→ to switch · esc to close/);
  await s.type('\x1b');
  await s.waitFor(MAIN);
  assert.doesNotMatch(s.screen(), /Current week/);
});

test('USAGE-PANEL: the command can be at work before its page comes, and Esc ends that; a page told to ask no more says until when, with no figures', async (t) => {
  const s = await usage(t, { limitedUntil: '9:12am', workMs: 1500 });
  await s.waitFor(/^❯ \/usage$[\s\S]*esc to interrupt/m);
  await s.waitFor(/ {2}✘ The usage page is rate limited until 9:12am\.\n/);
  await s.waitFor(/←\/→ to switch · r to retry · esc to close/);
  assert.doesNotMatch(s.screen(), /% used|esc to interrupt/);
  await s.type('\x1b');
  await s.waitFor(MAIN);
  const w = await usage(t, { workMs: 60_000 });
  await w.waitFor(/esc to interrupt/);
  await w.type('\x1b');
  // (MAIN alone does not tell: that line stands under a command at work as well. Its Esc has ended it once the rest is gone.)
  await w.waitFor(/^(?![\s\S]*(?:esc to interrupt|Settings))[\s\S]*\n {2}\? for shortcuts\s*$/);
});
