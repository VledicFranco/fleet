// The tasks, asked again at each event of one, as the hub is back and after an answer that failed: those that go on, for a session's page, and with them those that ended and the
// owner has yet to see that (A-25), for the canvas, which draws them, the tray, which takes the ones that wait for the owner, and the list, which names them all.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { AGAIN_MS, ApiError, get } from '../data/index.ts';
import { useFleet } from './route.ts';

/**
 * `asked`: with which `again` these came; null: none did yet. `known`: they are the hub's answer to the last asking: not before the first, not while the
 * hub is away nor until it has answered again since, not once a request failed or is under way for more than 2 s, whatever began after it, and not once `again`
 * changed (the owner came back) until that is answered.
 */
export interface TasksToSee { tasks: TaskInfo[]; asked: number | null; known: boolean }

/** A request under way for longer says nothing yet: what it gave before is no longer known to be so. */
const SLOW_MS = 2000;

/** The newest event of a task: with another one, what the hub says of them is another. */
function useTaskEvent(): number {
  const { events } = useFleet();
  return useMemo(() => events.findLast((e) => e.kind.startsWith('task.'))?.id ?? 0, [events]);
}

/**
 * Asks the hub at `path` (null: nothing) at once, at each event of a task, as `again` changes and as the hub is back; and, while the page is connected, again 5 s after each
 * request that failed. That there is no such thing (404) is an answer. Returns whether what it gave last is the hub's answer to the last asking (`known`, above): an event
 * of a task asks again and leaves it so for 2 s, so that nothing blinks at each of them, and takes it back if the answer fails or takes longer.
 * The askings are numbered. An answer is taken when it is newer than the one that stands, also after a later asking began: tasks that change one after
 * another, each before the hub answered, would else leave the page with what it said before the first of them for as long as they do. And each asking has
 * 2 s of its own, which a later one does not begin anew.
 */
function useAnswer<T>(path: string | null, again: number, got: (r: T) => void): boolean {
  const { connected } = useFleet(), lastTaskEvent = useTaskEvent(), first = useRef(true);
  /** The `again` the answer that stands came with; null: none came, one failed since, one is under way for more than 2 s, or the hub was away since. */
  const [answered, setAnswered] = useState<number | null>(null);
  /**
   * `last`: the newest asking. `stands`: the newest that was answered, or that answers no more (the hub was away since, or something else is asked for now).
   * `slow`: for each newer one, the clock of its 2 s. `of`: what they ask for.
   */
  const asks = useRef({ last: 0, stands: 0, slow: new Map<number, ReturnType<typeof setTimeout>>(), of: '' });
  /** Asking `n` and those before it are settled: their clocks stop, and none of them answers any more. */
  const settle = (n: number) => {
    const a = asks.current;
    a.stands = Math.max(a.stands, n);
    for (const [k, clock] of a.slow) if (k <= n) { clearTimeout(clock); a.slow.delete(k); }
  };
  useEffect(() => () => settle(asks.current.last), []);
  useEffect(() => {
    const a = asks.current, of = `${again} ${path}`, away = !first.current && !connected;
    if (path === null || away || a.of !== of) settle(a.last); // what was asked before the hub went, or of something else, is no answer to this
    a.of = of;
    if (path === null || away) { setAnswered(null); return undefined; } // the hub is gone: it is asked as it is back
    first.current = false;
    let later: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      const n = ++a.last;
      a.slow.set(n, setTimeout(() => setAnswered(null), SLOW_MS));
      get<T>(path)
        .then((r) => { if (n > a.stands) { settle(n); got(r); setAnswered(again); } })
        .catch((e: unknown) => {
          if (n <= a.stands) return;
          if (e instanceof ApiError && e.status === 404) { settle(n); setAnswered(again); return; }
          clearTimeout(a.slow.get(n));
          a.slow.delete(n);
          setAnswered(null); // what it said last stands until then, and is no longer known to be so
          if (connected && n === a.last) later = setTimeout(ask, AGAIN_MS); // a newer asking that is under way asks for it
        });
    };
    ask();
    return () => clearTimeout(later);
  }, [path, again, lastTaskEvent, connected]);
  return connected && answered === again;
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
