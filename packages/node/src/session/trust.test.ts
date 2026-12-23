// The one yes to a folder's trust question that a start may give (A-23), without a session around it. With one: daemon/handoff.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '@fleet/protocol';
import { ANSWER_MS } from './questions.ts';
import { TrustGate } from './trust.ts';
import { BOX, typed, until } from './typed.testkit.ts';

const NO = ' ❯ No, exit\n   Yes, I trust this folder', YES = '   No, exit\n ❯ Yes, I trust this folder';
const WHY = 'folder already trusted by the owner on the previous account';
/** The keys it types as it looks at \`screens\`, a second apart. */
const keys = (g: TrustGate, screens: string[], role: 'worker' | 'login' = 'worker') => screens.map((s, i) => g.key(role, s, 1_000_000 + i * 1000)?.key ?? null);

test('A-23 AC-4: a handoff\'s yes ends with its start: at the prompt box, as a prompt is taken, with its Enter, and at the next start', () => {
  const ends: Array<[string, (g: TrustGate) => void]> = [
    ['its prompt box stood, or it took a prompt: the question never came', (g) => g.passed()],
    ['typed', (g) => { assert.deepEqual(keys(g, [NO, YES]), [KEYS.down, KEYS.enter]); }],
    ['another start, which carries none', (g) => g.starts(false)],
  ];
  for (const [how, over] of ends) {
    const g = new TrustGate();
    g.starts(true);
    assert.equal(g.given, true);
    over(g);
    assert.equal(g.given, false, how);
    assert.equal(g.key('worker', NO, 9_000_000), null, how);
    assert.equal(g.key('worker', YES, 9_001_000), null, how);
  }
});

test('A-23 AC-4: it is typed at the marked yes alone, once, and says why; the owner\'s own yes is typed the same way, and ends the same', () => {
  const g = new TrustGate();
  g.starts(true);
  assert.deepEqual(g.key('worker', NO, 1000), { key: KEYS.down, used: null });
  assert.equal(g.key('worker', NO, 1600), null, 'the first key is given its time');
  assert.deepEqual(g.key('worker', NO, 1601), { key: KEYS.down, used: null });
  assert.deepEqual(g.key('worker', YES, 2300), { key: KEYS.enter, used: WHY });
  assert.equal(g.key('worker', YES, 3000), null);
  g.accept(9000);
  assert.deepEqual(g.key('worker', YES, 9100), { key: KEYS.enter, used: 'accepted by the owner in Fleet' });
  g.accept(20_000);
  g.passed();
  assert.equal(g.key('worker', YES, 21_000), null);
});

test('F32: a yes is one: while the first is on its way, and for the seconds its Enter has to show, another press is refused and says why; one whose Enter was lost can be given again', async (t) => {
  const g = new TrustGate();
  g.starts(false);
  assert.equal(g.accept(1000), null);
  assert.match(g.accept(1100) ?? 'taken', /^It was given that yes already/);
  assert.deepEqual(keys(g, [YES]), [KEYS.enter]); // typed at 1,000,000
  assert.match(g.accept(1_000_000 + ANSWER_MS - 1) ?? 'taken', /^It was given that yes already/);
  assert.equal(g.accept(1_000_000 + ANSWER_MS), null);
  g.starts(false);
  assert.equal(g.accept(1_000_000), null, 'another start asks anew');
  // Through the node, as the page's button does it: pressed twice at once, then again as the question is gone.
  const w = typed(t), press = () => w.s.trustFolder();
  w.draw(NO.replace('\n', '\r\n').replace(/^/, ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n'));
  await until(() => w.s.lastClass?.gate === 'trust');
  const twice = await Promise.allSettled([press(), press()]);
  assert.deepEqual(twice.map((r) => r.status), ['fulfilled', 'rejected']);
  await until(() => w.written.length > 0);
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true);
  await assert.rejects(press(), /^Error: It is not asking whether to trust its folder/);
  assert.deepEqual(w.written, [KEYS.down]);
});

test('A-23: a session Fleet made its folder for says yes there always; and what got past the question is known of this start alone', () => {
  const g = new TrustGate();
  g.starts(false);
  assert.deepEqual([g.past, keys(g, [YES, YES], 'login')], [false, [KEYS.enter, KEYS.enter]]);
  g.passed();
  assert.equal(g.past, true);
  g.starts(true);
  assert.equal(g.past, false);
});
