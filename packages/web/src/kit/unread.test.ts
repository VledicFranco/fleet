// Which computer that answers is not read (unread.ts), held as a rule: every order of what the page that reads can see is walked, up to six events with two
// computers, and at each state reached the rule is compared with what is so, which the test works out backwards from what happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NONE_UNREAD, notRead, REPORT_MS, seen, type Seen, type Unread } from './unread.ts';

/** A step of the walk: something the page sees, at the time it sees it, or a little more than half the time a report may take going by. */
type Step = { at: number; e: Seen } | { waits: true };

const EVENTS = 6, SETS: string[][] = [[], ['a'], ['b'], ['a', 'b']];

/**
 * What is so of computer `id` at `now`, from what happened: it answers, and of the readings since it came to answer and since the last `anew`, those after the last
 * one that named it are at least one, and the first of them is more than 120 s old.
 */
function unread(steps: readonly Step[], id: string, now: number): boolean {
  let online = false, run: number[] = [];
  for (const s of steps) {
    if ('waits' in s) continue;
    if (s.e.t === 'anew') run = [];
    else if (s.e.t === 'answer') { const is = s.e.online.includes(id); if (!is || !online) run = []; online = is; }
    else if (!online || s.e.names.includes(id)) run = [];
    else run.push(s.at);
  }
  return online && run.length > 0 && now - run[0] > REPORT_MS;
}

test('H-22 AC-5: at every state of every order of what the page that reads sees, up to six events with two computers, a computer is not read exactly when it answers, the last reading did not name it, and the first of that run of readings is more than 120 s old', () => {
  let walked = 0, states = 0, notReadAt = 0;
  const walk = (s: Unread, now: number, steps: Step[]): void => {
    if (steps.length === EVENTS) { walked++; return; }
    const next: Seen[] = [...SETS.map((online): Seen => ({ t: 'answer', online })), ...SETS.map((names): Seen => ({ t: 'read', at: now, names })), { t: 'anew' }];
    for (const step of [...next.map((e): Step => ({ at: now, e })), { waits: true } as const]) {
      const then = 'waits' in step ? s : seen(s, step.e), at = 'waits' in step ? now + REPORT_MS / 2 + 1000 : now, all = [...steps, step];
      const is = notRead(then, at).sort().join(), so = ['a', 'b'].filter((id) => unread(all, id, at)).join();
      if (is !== so) assert.fail(`not read: «${is}», and it is «${so}», after: ${all.map((x) => ('waits' in x ? 'waits' : `${x.e.t} ${x.e.t === 'answer' ? x.e.online.join('+') : x.e.t === 'read' ? x.e.names.join('+') : ''}`)).join(', ')}`);
      states++;
      if (is) notReadAt++;
      walk(then, at, all);
    }
  };
  walk(NONE_UNREAD, 0, []);
  assert.ok(walked > 900_000 && notReadAt > 1000, `${walked} orders of ${EVENTS} events were walked, ${states} states checked, in ${notReadAt} of them a computer was not read`);
});

test('H-22 AC-5: a computer no reading names is not read once the first such reading is more than 120 s old, not a moment before; named, or no longer answering, it is forgotten, and a page that is left begins anew', () => {
  const run = (...events: Seen[]) => events.reduce(seen, NONE_UNREAD);
  const two = run({ t: 'answer', online: ['desk', 'shed'] }, { t: 'read', at: 1000, names: ['desk'] }, { t: 'read', at: 11_000, names: ['desk'] });
  assert.deepEqual([notRead(two, 1000 + REPORT_MS), notRead(two, 1001 + REPORT_MS)], [[], ['shed']], 'from the first reading that did not name it, not from the last');
  assert.deepEqual(notRead(seen(two, { t: 'read', at: 200_000, names: ['desk', 'shed'] }), 900_000), [], 'named again');
  assert.deepEqual(notRead(seen(two, { t: 'read', at: 200_000, names: [] }), 200_000), ['shed'], 'desk is not named from now: it has its own 120 s');
  assert.deepEqual(notRead(seen(two, { t: 'answer', online: ['desk'] }), 900_000), [], 'it answers no more: that it is offline is said, not that it is not read');
  const again = run({ t: 'answer', online: ['shed'] }, { t: 'read', at: 0, names: [] }, { t: 'answer', online: [] }, { t: 'answer', online: ['shed'] });
  assert.deepEqual([notRead(again, 900_000), notRead(seen(again, { t: 'read', at: 500_000, names: [] }), 500_000 + REPORT_MS)], [[], []], 'back, it has the time anew, from the next reading');
  assert.deepEqual(notRead(seen(two, { t: 'anew' }), 900_000), [], 'the page was left: what it read before says nothing of now');
  assert.deepEqual(notRead(run({ t: 'answer', online: ['shed'] }), 900_000), [], 'no reading was taken: nothing is known, which is not «not read»');
});
