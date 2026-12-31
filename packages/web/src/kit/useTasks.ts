// The tasks, asked again at each event of one, as the hub is back and after an answer that failed: those that go on, for a session's page, and with them those that ended and the
// owner has yet to see that (A-25), for the canvas, which draws them, the tray, which takes the ones that wait for the owner, and the list, which names them all.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { AGAIN_MS, ApiError, get } from '../data/index.ts';
import { heard, known as isKnown, NOTHING_ASKED, SLOW_MS, type Heard } from './known.ts';
import { useFleet } from './route.ts';

/**
 * `asked`: with which `again` these came; null: none did yet. `known`: they are the hub's answer to what was asked last, by the rule of known.ts: not before the
 * first answer since the page was opened, seen again (`again` changed) or the hub came back, and not while an asking newer than the answer that stands has
 * failed, has run out, or has been out for more than 2 s.
 */
export interface TasksToSee { tasks: TaskInfo[]; asked: number | null; known: boolean }

/** A request the hub does not answer is given up after this long, and has failed: none stays out for ever. */
const LIMIT_MS = 10_000;

/** The newest event of a task: with another one, what the hub says of them is another. */
function useTaskEvent(): number {
  const { events } = useFleet();
  return useMemo(() => events.findLast((e) => e.kind.startsWith('task.'))?.id ?? 0, [events]);
}

/**
 * Asks the hub at `path` (null: nothing) at once, at each event of a task, as `again` changes and as the hub is back; and, while the page is connected, again 5 s after each
 * request that failed. That there is no such thing (404) is an answer. Returns whether what it gave last is known to be so (`known`, above).
 * This hook asks, keeps the clocks and gives requests up; whether an answer is taken and whether the tasks are known is the rule's alone (known.ts), which it tells
 * all it sees: an asking begins, is answered, fails or runs past its 2 s, the hub goes or is back, and `again` or `path` change. A request is given up once the rule
 * no longer waits for it (a newer answer was taken, the hub went, the page was left or seen again), after 10 s without an answer, and as the page goes.
 */
function useAnswer<T>(path: string | null, again: number, got: (r: T) => void): boolean {
  const { connected } = useFleet(), lastTaskEvent = useTaskEvent(), first = useRef(true), of = `${again} ${path}`;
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
          if (e instanceof ApiError && e.status === 404) { tell({ t: 'answers', n }); return; }
          tell({ t: 'fails', n }); // what it said last stands until then, and is no longer known to be so
          if (connected && n === a.state.last) later = setTimeout(ask, AGAIN_MS); // a newer asking that is under way asks for it
        });
    };
    ask();
    return () => clearTimeout(later);
  }, [path, again, lastTaskEvent, connected]);
  return connected && is.of === of && is.known;
}

function useTasks(which: string, again: number): TasksToSee {
  const [got, setGot] = useState<Omit<TasksToSee, 'known'>>({ tasks: [], asked: null });
  const known = useAnswer<{ tasks: TaskInfo[] }>(`/api/tasks?${which}&limit=50`, again, (r) => setGot({ tasks: r.tasks, asked: again }));
  return useMemo(() => ({ ...got, known }), [got, known]);
}

/** One task, whatever became of it and whoever saw that; null: none is asked for, or the hub has not said it. */
export function useTask(id: number | undefined): TaskInfo | null {
  const [got, setGot] = useState<TaskInfo | null>(null);
  useAnswer<TaskInfo>(id === undefined ? null : `/api/tasks/${id}`, 0, setGot);
  return got && got.id === id ? got : null;
}

export const useActiveTasks = (): TaskInfo[] => useTasks('active=1', 0).tasks;
/** Those that go on, then those whose end the owner has yet to see, on whichever device: the hub knows (`endUnseen`, @fleet/protocol). `again`: asked once more as it changes. */
export const useTasksToSee = (again = 0): TasksToSee => useTasks('active=1&unseen=1', again);
