import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FromKeeper } from '@fleet/protocol';
import { A, B } from './run.testkit.ts';
import { Teller } from './teller.ts';

/** A hub that takes what it is told while it is `up`, in short: a step's kind, or `again` and the end's. */
function hub(release: string | null, up = true) {
  const heard: string[] = [];
  const ids: unknown[] = [];
  const h = {
    release, up, heard, ids,
    send: (m: FromKeeper) => {
      if (!h.up) return false;
      const end = m.t === 'release.again' ? m.ended : m;
      if (end.t !== 'release.event' && end.t !== 'committed') throw new Error(`told ${end.t}`);
      heard.push(`${m.t === 'release.again' ? 'again ' : ''}${end.t === 'committed' ? 'committed' : end.kind}`);
      ids.push(end.t === 'committed' ? end.id : end.data.id);
      return true;
    },
  };
  return h;
}

test('O-18 AC-2: steps told while no hub has the port, or to one already gone, reach the next one once and in order', () => {
  const t = new Teller();
  const gone = hub(A, false);
  t.step(gone, 'preparing', { release: B });
  t.step(null, 'starting', { release: B });
  t.step(null, 'failed', { release: B });
  const next = hub(A);
  t.gotPort(gone, A); // it died as it got the port: nothing is lost with it
  t.gotPort(next, A);
  assert.deepEqual(next.heard, ['preparing', 'starting', 'failed']);
});

test('O-18 AC-3: every hub that gets the port is told again how the last release ended, by the same id; a step is no end', () => {
  const t = new Teller();
  const [first, second, third] = [hub(A), hub(A), hub(A)];
  t.gotPort(first, A);
  t.step(first, 'preparing', { release: B });
  t.step(first, 'failed', { release: B });
  t.gotPort(second, A);
  t.gotPort(third, A);
  assert.deepEqual([first.heard, second.heard, third.heard], [['preparing', 'failed'], ['again failed'], ['again failed']]);
  assert.ok(typeof first.ids[1] === 'string' && first.ids[1] === second.ids[0] && second.ids[0] === third.ids[0]);
  assert.equal(first.ids[0], undefined);
});

test('O-18 AC-2: ends before the last one are told again too, before what waited, and only the newest eight are kept', () => {
  const t = new Teller();
  t.step(hub(A), 'failed', { release: B }); // it took it, and died before it wrote it down
  t.step(null, 'rolled-back', { release: A });
  const next = hub(null);
  t.gotPort(next, A);
  assert.deepEqual(next.heard, ['again failed', 'rolled-back']);
  for (let i = 0; i < 20; i++) t.step(next, 'failed', { release: B });
  const last = hub(null);
  t.gotPort(last, A);
  assert.deepEqual(last.ids, next.ids.slice(-8));
});

test('O-18: a commit is told again only while its release stands, and only the newest: in a canary it would pass for the verdict', () => {
  const t = new Teller();
  t.committed(null, { release: B, previous: A });
  const canary = hub(B);
  t.gotPort(canary, A); // B was given up and is tried again: A stands
  assert.deepEqual(canary.heard, []);
  t.committed(canary, { release: B, previous: A });
  const next = hub(B);
  t.gotPort(next, B);
  assert.deepEqual([next.heard, next.ids], [['again committed'], canary.ids]);
});

test('O-18 AC-3: a release committed as its hub died is told to the next one as an end; the hub before is never told it as its own', () => {
  const t = new Teller();
  const old = hub(A);
  t.committed(old, { release: B, previous: A });
  assert.deepEqual(old.heard, [], 'the hub before would move the computers to a release it does not run');
  const again = hub(B);
  t.gotPort(again, B);
  assert.deepEqual(again.heard, ['again committed']);
});
