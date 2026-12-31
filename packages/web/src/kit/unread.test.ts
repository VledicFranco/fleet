// Which computer that answers is not read (unread.ts), held as a rule: every order of what the page that reads can see is walked, up to five events with two
// computers and two links each, and at each state reached the rule is compared with what is so, which the test works out from what happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NONE_UNREAD, notRead, REPORT_MS, seen, type Link, type Seen, type Unread } from './unread.ts';

/** A step of the walk: something the page sees, or time going by: a little more than half the time a report may take, or a little more than all of it. */
type Step = Seen | { waits: number };

const EVENTS = 5, HAS: Array<string | null> = [null, 'x', 'y'], SETS: string[][] = [[], ['a'], ['b'], ['a', 'b']];
const ANSWERS: Link[][] = HAS.flatMap((a) => HAS.map((b) => [...(a ? [{ id: 'a', link: a }] : []), ...(b ? [{ id: 'b', link: b }] : [])]));

/**
 * What is so of computer `id`, from what happened: the last reading taken answered and nothing was lost since (none failed, the hub did not go, the page was not
 * left), it left the computer out, the computer answers, and the page had seen its present link, in one run of answering by it, for more than 120 s at that reading.
 */
function unread(steps: readonly Seen[], id: string): boolean {
  let run = null as { link: string; first: number } | null, reading = null as { at: number; names: readonly string[] } | null;
  for (const e of steps) {
    if (e.t === 'lost') reading = null;
    else if (e.t === 'read') reading = e;
    else {
      const has = e.online.find((c) => c.id === id);
      run = !has ? null : run?.link === has.link ? run : { link: has.link, first: e.at };
    }
  }
  return run !== null && reading !== null && !reading.names.includes(id) && reading.at - run.first > REPORT_MS;
}

test('H-22 AC-5: at every state of every order of what the page that reads sees, up to five events with two computers and two links each, a computer is not read exactly when the last reading taken answered and stands, it left the computer out, the computer answers, and its present link was known for more than 120 s at that reading', () => {
  let walked = 0, states = 0, notReadAt = 0;
  /** `happened`: what the page saw until now; `steps`: how many steps that took, the waits among them. */
  const walk = (s: Unread, now: number, happened: Seen[], steps: number): void => {
    if (steps === EVENTS) { walked++; return; }
    const next: Step[] = [...ANSWERS.map((online): Seen => ({ t: 'answer', at: now, online })), ...SETS.map((names): Seen => ({ t: 'read', at: now, names })), { t: 'lost' }, { waits: REPORT_MS / 2 + 1000 }, { waits: REPORT_MS + 1000 }];
    for (const step of next) {
      const waits = 'waits' in step, then = waits ? s : seen(s, step), all = waits ? happened : [...happened, step];
      const is = [...notRead(then)].sort().join(), so = ['a', 'b'].filter((id) => unread(all, id)).join();
      if (is !== so) assert.fail(`not read: «${is}», and it is «${so}», after: ${all.map((e) => `${e.t}${e.t === 'lost' ? '' : ` at ${e.at / 1000} s`} ${e.t === 'answer' ? e.online.map((c) => c.id + c.link).join('+') : e.t === 'read' ? e.names.join('+') : ''}`).join(', ')}`);
      states++;
      if (is) notReadAt++;
      walk(then, waits ? now + step.waits : now, all, steps + 1);
    }
  };
  walk(NONE_UNREAD, 0, [], 0);
  assert.ok(walked > 1_000_000 && notReadAt > 5000, `${walked} orders of ${EVENTS} events were walked, ${states} states checked, in ${notReadAt} of them a computer was not read`);
});

test('H-22 AC-5: only a reading says that a computer is not read, of one it leaves out whose link was known for more than 120 s by then, not a moment before; a link that changes begins anew, one that answers no more is forgotten, and what is lost takes the words and keeps the links', () => {
  const run = (...events: Seen[]) => events.reduce(seen, NONE_UNREAD);
  const both: Link[] = [{ id: 'desk', link: 'x' }, { id: 'shed', link: 'x' }], at = (ms: number, ...names: string[]): Seen => ({ t: 'read', at: ms, names });
  const two = run({ t: 'answer', at: 1000, online: both });
  assert.deepEqual([notRead(two), notRead(seen(two, at(1000 + REPORT_MS, 'desk'))), notRead(seen(two, at(1001 + REPORT_MS, 'desk')))], [[], [], ['shed']], 'no reading says nothing; at 120 s, not yet');
  const again = seen(two, { t: 'answer', at: 100_000, online: both });
  assert.deepEqual(notRead(seen(again, at(130_000, 'desk'))), ['shed'], 'from when the link was first seen, not last');
  const said = seen(two, at(200_000, 'desk'));
  assert.deepEqual(notRead(seen(said, at(210_000, 'desk', 'shed'))), [], 'named again');
  assert.deepEqual(notRead(seen(said, at(210_000, 'shed'))), ['desk'], 'each reading says it by itself, of what it leaves out');
  assert.deepEqual([notRead(seen(said, { t: 'lost' })), notRead(run({ t: 'answer', at: 1000, online: both }, at(200_000, 'desk'), { t: 'lost' }, at(900_000, 'desk')))], [[], ['shed']], 'lost, the words go; the links stand, and the next reading says it at once');
  const changed = seen(said, { t: 'answer', at: 300_000, online: [both[0], { id: 'shed', link: 'y' }] });
  assert.deepEqual([notRead(changed), notRead(seen(changed, at(300_000 + REPORT_MS, 'desk'))), notRead(seen(changed, at(300_001 + REPORT_MS, 'desk')))], [[], [], ['shed']], 'another link: said no more, and 120 s anew');
  const back = run({ t: 'answer', at: 1000, online: both }, at(200_000, 'desk'), { t: 'answer', at: 300_000, online: [both[0]] }, { t: 'answer', at: 400_000, online: both });
  assert.deepEqual([notRead(back), notRead(seen(back, at(400_000 + REPORT_MS, 'desk'))), notRead(seen(back, at(400_001 + REPORT_MS, 'desk')))], [[], [], ['shed']], 'it answered no more: back by the same link, it has the time anew');
  assert.deepEqual(notRead(run(at(900_000), { t: 'answer', at: 900_000, online: both })), [], 'a reading from before the computer answered says nothing of it');
});
