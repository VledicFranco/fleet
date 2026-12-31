// An account's usage read off the page as Claude Code 2.1.358 draws it (USAGE-PANEL), by the real node in a real terminal: fake-claude draws a page higher than an ordinary terminal that goes on
// scanning for ever, and one that was told to ask no more. No hub: the node's own reading, and an ordinary session of the owner's where that page stands.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Daemon } from '@fleet/node';
import { FAKE_CLAUDE } from './harness.ts';

const until = async (what: string, cond: () => boolean) => {
  for (const end = Date.now() + 60_000; !cond(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
};

/** A node with one account, logged in, whose `/usage` is as `asks` says. */
async function node(t: TestContext, asks: object) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-usage-'))), work = path.join(dir, 'work'), data = path.join(dir, 'node'), account = path.join(dir, 'account');
  for (const d of [work, data, account]) fs.mkdirSync(d);
  for (const [f, holds] of [['.fake-onboarded', 'x'], ['.fake-credentials.json', '{"fake":true}'], ['.fake-trusted.json', JSON.stringify([work])], ['.fake-usage.json', JSON.stringify({ weekPct: 42, sessionPct: 7, ...asks })]]) fs.writeFileSync(path.join(account, f), holds);
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ nodeId: 'node_t', accounts: [{ id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: account, status: 'ready', usage: null, adopted: false }], sessions: [] }));
  const d = new Daemon({ name: 't', dataDir: data, hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: FAKE_CLAUDE, maxSessions: 4, version: '0', usageCheckMs: 3_600_000 });
  t.after(async () => { await d.shutdown(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });
  await d.start();
  return { d, work };
}

test('USAGE-PANEL 1: Fleet\'s own check has the figures of a page that goes on scanning for ever, the newer one and not the one it showed first, once the command was at work for a while', { timeout: 120_000 }, async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined), { d } = await node(t, { tall: true, workMs: 2500 }), began = Date.now();
  await d.accounts.usage.look();
  const { usage, status } = d.accounts.must('acc_1');
  assert.deepEqual([usage?.source, usage?.weekPct, usage?.weekResetsText, status], ['probe', 42, 'Jan 5, 2027, 9pm (Etc/UTC)', 'ready']);
  assert.ok(Date.now() - began < 40_000, `${Date.now() - began} ms`);
  assert.deepEqual(logged.mock.calls.map((c) => String(c.arguments[0])).filter((l) => /usage/.test(l)), []);
});

test('USAGE-PANEL 2: a page that was told to ask no more is said in words to who asks, and is not asked again', { timeout: 120_000 }, async (t) => {
  const at = new Date(Date.now() + 2 * 3_600_000), time = `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')}${at.getHours() < 12 ? 'am' : 'pm'}`;
  const { d } = await node(t, { limitedUntil: time }), says = new RegExp(`^Error: It is told to wait: Claude Code says that the usage page is rate limited until ${time}, by its computer's clock`);
  await assert.rejects(d.probeAccount('acc_1'), says);
  const began = Date.now();
  await assert.rejects(d.probeAccount('acc_1'), says);
  await d.accounts.usage.look();
  assert.ok(Date.now() - began < 1000, 'no claude is started for it');
  assert.equal([...d.sessions.values()].filter((s) => s.pty).length, 0);
});

test('USAGE-PANEL 1: in an ordinary session of 36 rows where the owner opened /usage nothing is typed for anybody, though the page\'s footer is not on the screen; closed, a prompt goes in', { timeout: 120_000 }, async (t) => {
  const { d, work } = await node(t, { tall: true }), s = d.session((await d.spawn({ accountId: 'acc_1', cwd: work, role: 'worker', name: 'w' })).id);
  await until('its prompt box', () => s.info.state === 'idle' && s.lastClass?.box === true);
  for (const keys of ['/usage', '\r']) { s.write(keys, { human: true }); await new Promise((r) => setTimeout(r, 400)); }
  await until('the page, with all that comes on it a moment later', () => s.lastClass?.usagePanel === true && /Current week \(Fable\)/.test(s.mirror.screenText()));
  assert.deepEqual([s.info.rows, /to switch/.test(await s.screen()), s.info.state, s.lastClass?.box], [36, false, 'idle', false]);
  for (const only of [{}, { alone: true, wait: false }]) await assert.rejects(s.submit('hello', only), /^Error: It shows its settings and usage page in the place of its prompt box: close that first, with esc, in its terminal$/);
  await assert.rejects(s.submit('a note', { emptyBox: true, wait: false }), /^Error: its prompt box is not drawn$/);
  s.write('\x1b', { human: true });
  await until('its prompt box again', () => s.lastClass?.box === true);
  assert.deepEqual(await s.submit('hello'), { accepted: true });
});
