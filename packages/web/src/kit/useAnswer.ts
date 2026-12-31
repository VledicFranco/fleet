// What the hub answers at one of its addresses, asked again at each event that changes it: the tasks (useTasks.ts), the owner's objectives and one of them (workstreams/).
import { useEffect, useMemo, useRef, useState } from 'react';
import { AGAIN_MS, ApiError, get } from '../data/index.ts';
import { heard, known as isKnown, NOTHING_ASKED, SLOW_MS, type Heard } from './known.ts';
import { useFleet } from './route.ts';

/** A request the hub does not answer is given up after this long, and has failed: none stays out for ever. */
const LIMIT_MS = 10_000;

/**
 * Asks the hub at `path` (null: nothing) at once, at each event whose kind begins as one of `on` does, as `again` changes and as the hub is back; and, while the page is
 * connected, again 5 s after each request that failed. `on` has no default, for what changes an answer is the asker's to know, and one left out is never seen to be missing.
 * That there is no such thing (404) is an answer: `missing` hears it. Returns whether what it gave last is known to be so (known.ts; for the tasks, `TasksToSee.known`).
 * This hook asks, keeps the clocks and gives requests up; whether an answer is taken and whether it is known is the rule's alone (known.ts), which it tells
 * all it sees: an asking begins, is answered, fails or runs past its 2 s, the hub goes or is back, and `again` or `path` change. A request is given up once the rule
 * no longer waits for it (a newer answer was taken, the hub went, the page was left or seen again), after 10 s without an answer, and as the page goes.
 */
export function useAnswer<T>(path: string | null, on: readonly string[], got: (r: T) => void, { again = 0, missing }: { again?: number; missing?: () => void } = {}): boolean {
  const { connected, events } = useFleet(), first = useRef(true), of = `${again} ${path}`;
  const lastEvent = useMemo(() => events.findLast((e) => on.some((kind) => e.kind.startsWith(kind)))?.id ?? 0, [events, on]);
  /** What the rule holds, for what and under which connection it was told last, and of each asking that may still answer its request and its clocks. */
  const asked = useRef({ state: NOTHING_ASKED, of, connected, live: new Map<number, { stop: AbortController; clocks: Array<ReturnType<typeof setTimeout>> }>() });
  const [is, setIs] = useState({ of, known: false });
  /** Asking `n` is waited for no longer: its clocks stop and its request is given up. */
  const drop = (n: number) => {
    const one = asked.current.live.get(n);
    if (!one) return;
    asked.current.live.delete(n);
    for (const clock of one.clocks) clearTimeout(clock);
    one.stop.abort();
  };
  /** Tells the rule what happened, gives up what it waits for no longer, and reads it. */
  const tell = (e: Heard) => {
    const a = asked.current;
    a.state = heard(a.state, e);
    for (const n of [...a.live.keys()]) if (!a.state.out.some((o) => o.n === n)) drop(n);
    const now = isKnown(a.state, Date.now());
    setIs((was) => (was.of === a.of && was.known === now ? was : { of: a.of, known: now }));
  };
  useEffect(() => () => { for (const n of [...asked.current.live.keys()]) drop(n); }, []);
  useEffect(() => {
    const a = asked.current, away = !first.current && !connected;
    if (a.connected !== connected) { a.connected = connected; tell({ t: connected ? 'back' : 'away' }); }
    if (a.of !== of) { a.of = of; tell({ t: 'anew' }); }
    if (path === null || away) return undefined; // the hub is gone: it is asked as it is back
    first.current = false;
    let later: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      tell({ t: 'asks', at: Date.now() });
      const n = a.state.last, stop = new AbortController();
      a.live.set(n, { stop, clocks: [setTimeout(() => tell({ t: 'late', n }), SLOW_MS), setTimeout(() => stop.abort(), LIMIT_MS)] });
      get<T>(path, stop.signal)
        .then((r) => {
          if (!a.live.has(n)) return;
          tell({ t: 'answers', n });
          if (a.state.stands === n) got(r); // the rule took it
        })
        .catch((e: unknown) => {
          if (!a.live.has(n)) return;
          if (e instanceof ApiError && e.status === 404) {
            tell({ t: 'answers', n });
            if (a.state.stands === n) missing?.();
            return;
          }
          tell({ t: 'fails', n }); // what it said last stands until then, and is no longer known to be so
          if (connected && n === a.state.last) later = setTimeout(ask, AGAIN_MS); // a newer asking that is under way asks for it
        });
    };
    ask();
    return () => clearTimeout(later);
  }, [path, again, lastEvent, connected]);
  return connected && is.of === of && is.known;
}
