// The one yes to a folder's trust question that a start may give (A-23), without a session around it. With one: daemon/handoff.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '@fleet/protocol';
import { TrustGate } from './trust.ts';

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
  g.accept();
  assert.deepEqual(g.key('worker', YES, 4000), { key: KEYS.enter, used: 'accepted by the owner in Fleet' });
  g.accept();
  g.passed();
  assert.equal(g.key('worker', YES, 5000), null);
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
