// Whether the tasks are known (known.ts), held as a rule and not by inputs: every order of what the hook can see is walked, up to seven events with up
// to four askings, and the rule is checked for each state reached against what happened, which the test keeps in its own words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heard, known, NOTHING_ASKED, SLOW_MS, type Asked, type Heard } from './known.ts';

/** One asking as the test saw it: when it began, in which stretch, what came of it, and whether it ran past its 2 s. */
interface Asking { at: number; stretch: number; fate: 'out' | 'answered' | 'failed'; late: boolean }
/**
 * What happened. A stretch ends as the hub goes or comes back and as the page is left or seen again: an answer counts only in the stretch its asking began in.
 * `inOrder`: the askings of this stretch that were answered were so in the order they began.
 */
interface World { now: number; asked: readonly Asking[]; stretch: number; away: boolean; inOrder: boolean }
/** A step of the walk: something the hook sees, or more than 2 s going by with nothing said. */
type Step = Heard | { t: 'waits' };

const EVENTS = 7, ASKINGS = 4;
const START: World = { now: 0, asked: [], stretch: 0, away: false, inOrder: true };

/** Every step that can come next: an asking is answered or fails once, and runs past its 2 s once, in any order with all else. */
function next(w: World): Step[] {
  const out = w.asked.flatMap((a, i) => (a.fate === 'out' ? [i + 1] : []));
  return [
    ...(w.asked.length < ASKINGS ? [{ t: 'asks', at: w.now } as const] : []),
    ...out.flatMap((n): Step[] => [{ t: 'answers', n }, { t: 'fails', n }, ...(w.asked[n - 1].late ? [] : [{ t: 'late', n } as const])]),
    { t: 'away' }, { t: 'back' }, { t: 'anew' }, { t: 'waits' },
  ];
}

function after(w: World, e: Step): World {
  const one = (n: number, change: Partial<Asking>) => w.asked.map((a, i) => (i === n - 1 ? { ...a, ...change } : a));
  switch (e.t) {
    case 'asks': return { ...w, asked: [...w.asked, { at: e.at, stretch: w.stretch, fate: 'out', late: false }] };
    case 'answers': {
      const mine = w.asked[e.n - 1].stretch === w.stretch, before = w.asked.some((a, i) => i + 1 > e.n && a.stretch === w.stretch && a.fate === 'answered');
      return { ...w, asked: one(e.n, { fate: 'answered' }), inOrder: w.inOrder && !(mine && before) };
    }
    case 'fails': return { ...w, asked: one(e.n, { fate: 'failed' }) };
    case 'late': return { ...w, asked: one(e.n, { late: true }) };
    case 'waits': return { ...w, now: w.now + SLOW_MS + 100 };
    default: return { ...w, stretch: w.stretch + 1, away: e.t === 'away' ? true : e.t === 'back' ? false : w.away, inOrder: true };
  }
}

/** What is wrong with this state after these steps, by the rule; null: nothing. */
function wrong(was: Asked, s: Asked, w: World, e: Step): string | null {
  // The answer that stands never goes back to an older one: it is a newer one, or none once a stretch ends.
  if (s.stands < was.stands && !(s.stands === 0 && (e.t === 'away' || e.t === 'back' || e.t === 'anew'))) return `the answer that stands went back from ${was.stands} to ${s.stands}`;
  // An answer that counts is taken, also after a later asking began: one of this stretch that is newer than the one that stood.
  if (e.t === 'answers' && w.asked[e.n - 1].stretch === w.stretch && e.n > was.stands && s.stands !== e.n) return `the answer of asking ${e.n} was not taken, though it is newer than ${was.stands}`;
  const mine = w.asked.filter((a) => a.stretch === w.stretch);
  if (known(s, w.now)) {
    // Never before the first answer since the page was opened, seen again, or the hub came back.
    if (w.away) return 'known while the hub is away';
    const stands = w.asked[s.stands - 1];
    if (!stands || stands.fate !== 'answered' || stands.stretch !== w.stretch) return `known on asking ${s.stands}, which was not answered since the page was opened, seen again, or the hub came back`;
    // Never while an asking newer than the answer that stands has failed, has run out, or has been out for more than 2 s.
    const newer = w.asked.findIndex((a, i) => i + 1 > s.stands && (a.fate === 'failed' || a.late || (a.fate === 'out' && w.now - a.at > SLOW_MS)));
    if (newer >= 0) return `known on asking ${s.stands} while asking ${newer + 1} ${w.asked[newer].fate === 'failed' ? 'has failed' : w.asked[newer].late ? 'has run out' : 'has been out for more than 2 s'}`;
    return null;
  }
  // Once every asking is answered in order with nothing failed, known is true.
  if (!w.away && mine.length > 0 && w.inOrder && mine.every((a) => a.fate === 'answered')) return 'not known, though every asking was answered in order and none failed';
  return null;
}

test('H-22 AC-4, AC-6: in every order of what the hook sees, up to seven events with four askings, the tasks are never known on an answer that a newer asking put in doubt, nor before the first answer since the page was opened, seen again or the hub came back; the answer that stands never goes back; and askings answered in order are known', () => {
  let walked = 0, states = 0, knownAt = 0;
  const walk = (s: Asked, w: World, steps: Step[]): void => {
    if (steps.length === EVENTS) { walked++; return; }
    for (const e of next(w)) {
      const then = e.t === 'waits' ? s : heard(s, e), world = after(w, e), all = [...steps, e];
      const is = wrong(s, then, world, e);
      if (is) assert.fail(`${is}, after: ${all.map((x) => ('n' in x ? `${x.t} ${x.n}` : x.t)).join(', ')}`);
      states++;
      if (known(then, world.now)) knownAt++;
      walk(then, world, all);
    }
  };
  walk(NOTHING_ASKED, START, []);
  assert.ok(walked > 400_000 && knownAt > 20_000, `${walked} orders of ${EVENTS} events were walked, ${states} states checked, ${knownAt} of them known`);
});

test('H-22 AC-4: the two orders in which an older answer came after a newer asking had failed, or had run past its 2 s, leave the tasks not known; the next answer makes them so', () => {
  const run = (from: Asked, ...events: Heard[]) => events.reduce(heard, from);
  const first = run(NOTHING_ASKED, { t: 'asks', at: 0 }, { t: 'answers', n: 1 }, { t: 'asks', at: 0 }, { t: 'asks', at: 100 });
  // The newer one fails at 0.5 s, the older one answers at 1 s.
  const failed = run(first, { t: 'fails', n: 3 }, { t: 'answers', n: 2 });
  assert.deepEqual([known(first, 400), failed.stands, known(failed, 1000)], [true, 2, false]);
  assert.equal(known(run(failed, { t: 'asks', at: 5500 }, { t: 'answers', n: 4 }), 5600), true);
  // Both run past their 2 s, the older one answers at 3 s, the newer one never does.
  const late = run(first, { t: 'late', n: 2 }, { t: 'late', n: 3 }, { t: 'answers', n: 2 });
  assert.deepEqual([late.stands, known(late, 3000), known({ ...late, lost: 0 }, 3000)], [2, false, false], 'by what ran out, and by the clock alone');
  assert.equal(known(heard(late, { t: 'answers', n: 3 }), 60_000), true);
});
