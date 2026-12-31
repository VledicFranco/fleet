// An account whose plan Claude Code refuses (ended or unpaid), through the real Daemon and a stub PTY: told by the hook of the turn that ended so, kept over checks that show no figures and over
// a restart, and over once a check reads figures or a turn on it goes through. The test plays Claude Code's hooks and screens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';
import { BOX, computer, PANEL, until } from './conversation.testkit.ts';
import { clockIn, limited, older, plays } from './usage-page.testkit.ts';

const ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due", SAID = `${ENDED} · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)`;
const LONG = { timeout: 160_000 };
type Computer = ReturnType<typeof computer>;
const begins = (s: ManagedSession) => { s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }); };
const refuses = (s: ManagedSession) => { begins(s); s.handleHook({ hook_event_name: 'StopFailure', error: 'unknown', last_assistant_message: SAID }); };
const passes = (s: ManagedSession) => { s.handleHook({ hook_event_name: 'Stop', last_assistant_message: 'done' }); };
/** What was told of the first account: its events, in order. */
const told = (c: Computer) => c.events.filter((e) => e.accountId === 'acc_1' && /^account\.(depleted|recovered)$/.test(e.kind)).map((e) => [e.kind, e.data.reason]);
const is = (d: Awaited<ReturnType<Computer['node']>>) => { const { status, depletedUntil, depletedReason } = d.accounts.must('acc_1'); return [status, depletedUntil ?? null, depletedReason ?? null]; };
const REFUSED = ['depleted', null, ENDED], TOLD = ['account.depleted', ENDED], READY = ['ready', null, null];

test('PLAN-ENDED: a turn that is refused for its plan calls the account refused, with no end, told once however many are refused after it; the session is limited by those words', async (t) => {
  const c = computer(t), d = await c.node(), [a, b] = [await c.spawn('a'), await c.spawn('b')];
  refuses(a);
  assert.deepEqual([is(d), a.info.state, a.info.limitHit?.message], [REFUSED, 'limited', ENDED]);
  refuses(b);
  refuses(a);
  d.accounts.recover();
  assert.deepEqual([is(d), b.info.state, told(c)], [REFUSED, 'limited', [TOLD]]);
  assert.equal(d.accounts.must('acc_2').status, 'ready');
});

test('PLAN-ENDED: a turn that began after the refusal and goes through makes the account ready again, once; one from before it, one on another account and one that failed say nothing', async (t) => {
  const c = computer(t), d = await c.node(), [a, b] = [await c.spawn('a'), await c.spawn('b')], other = d.session((await d.spawn({ accountId: 'acc_2', cwd: c.work, role: 'worker', name: 'other' })).id);
  begins(b);
  refuses(a);
  passes(b);
  begins(other);
  passes(other);
  assert.deepEqual(is(d), REFUSED, 'it was under way as the plan was refused');
  begins(b);
  b.handleHook({ hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: 'API Error: 529 overloaded' });
  passes(b);
  begins(b);
  refuses(a);
  passes(b);
  assert.deepEqual(is(d), REFUSED, 'nor one that a refusal came after');
  begins(b);
  passes(b);
  passes(b);
  assert.deepEqual([is(d), told(c)], [READY, [TOLD, ['account.recovered', 'a turn went through']]]);
});

test('PLAN-ENDED: a check that shows no figures leaves the account refused, and says that a payment can take minutes to count; one that reads some makes it ready, also one that Fleet makes by itself', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), a = await c.spawn('a'), logged = t.mock.method(console, 'error', () => undefined);
  refuses(a);
  d.accounts.must('acc_2').status = 'needs-login'; // (only the first is looked at)
  const first = d.accounts.usage.look();
  await until(() => c.runs.length > 1);
  c.runs[1].prints(BOX);
  await until(() => c.runs[1].written.includes('\r'));
  await first; // (its panel never comes)
  assert.deepEqual([is(d), told(c), logged.mock.calls.length], [REFUSED, [TOLD], 1]);
  assert.match(String(logged.mock.calls[0].arguments[0]), /could not be read: Claude Code shows no usage for this account, whose plan it refused\. A payment can take a few minutes to count: check again then$/);
  const second = d.accounts.probe('acc_1', true);
  await until(() => c.runs.length > 2);
  c.runs[2].prints(BOX);
  await until(() => c.runs[2].written.includes('\r'));
  c.runs[2].prints(PANEL);
  await second;
  assert.deepEqual([is(d), told(c)], [READY, [TOLD, ['account.recovered', 'probe shows headroom']]]);
});

test('PLAN-ENDED, USAGE-PANEL: a refused account stays refused where its page tells to wait, which is what the owner hears then and no word of a payment, and where it shows an older figure; asked again once that is over, figures of now end it', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), a = await c.spawn('a'), time = clockIn(120), waits = new RegExp(`^Error: It is told to wait: Claude Code says that the usage page is rate limited until ${time}, by its computer's clock\\. It can be checked again once that is over$`);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  refuses(a);
  const asked = d.probeAccount('acc_1');
  await Promise.all([assert.rejects(asked, waits), plays(c, 1, limited(time))]);
  await assert.rejects(d.probeAccount('acc_1'), waits);
  assert.deepEqual([is(d), told(c), c.runs.length], [REFUSED, [TOLD], 2]);
  t.mock.timers.setTime(Date.now() + 122 * 60_000);
  const second = d.probeAccount('acc_1'), stale = assert.rejects(second, /^Error: the usage page could not refresh its figures: /);
  await plays(c, 2, older(41, 'Showing last-known usage'));
  await sleep(1000);
  t.mock.timers.setTime(Date.now() + 16_000); // (which only the clock says)
  await stale;
  assert.deepEqual([is(d), told(c)], [REFUSED, [TOLD]]);
  await Promise.all([d.probeAccount('acc_1'), plays(c, 3, PANEL)]);
  assert.deepEqual([is(d), told(c)], [READY, [TOLD, ['account.recovered', 'probe shows headroom']]]);
});

test('PLAN-ENDED: a node that starts again keeps the refusal, and the session that met it is at no moment at rest, where a note of Fleet\'s would go in', async (t) => {
  const c = computer(t);
  let d = await c.node();
  const a = await c.spawn('a');
  c.said(a.id);
  refuses(a);
  c.events.length = 0;
  d = await c.node();
  const again = d.session(a.id);
  c.starts(again, 'resume', a.id);
  c.last().prints(BOX);
  assert.ok(await again.waitFor((i) => i.state !== 'spawning', 5000));
  const states = c.events.filter((e) => e.kind === 'session.state' && e.sessionId === a.id).map((e) => e.data.to);
  assert.deepEqual([is(d), again.info.state, states, told(c)], [REFUSED, 'limited', ['spawning', 'limited'], []]);
});
