// The tasks, asked again at each event of one, as the hub is back and after an answer that failed: those that go on, for a session's page, and with them those that ended and the
// owner has yet to see that (A-25), for the canvas, which draws them, the tray, which takes the ones that wait for the owner, and the list, which names them all.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { AGAIN_MS, ApiError, get } from '../data/index.ts';
import { useFleet } from './route.ts';

/** `asked`: with which `again` these came; null: none did yet. */
export interface TasksToSee { tasks: TaskInfo[]; asked: number | null }

/** The newest event of a task: with another one, what the hub says of them is another. */
function useTaskEvent(): number {
  const { events } = useFleet();
  return useMemo(() => events.findLast((e) => e.kind.startsWith('task.'))?.id ?? 0, [events]);
}

/** Asks the hub at `path` (null: nothing) at once, at each event of a task, as `again` changes and as the hub is back; and, while the page is connected, again 5 s after each request that failed. That there is no such thing (404) is an answer. */
function useAnswer<T>(path: string | null, again: number, got: (r: T) => void): void {
  const { connected } = useFleet(), lastTaskEvent = useTaskEvent(), first = useRef(true);
  useEffect(() => {
    if (path === null || (!first.current && !connected)) return undefined; // the hub is gone: it is asked as it is back
    first.current = false;
    let over = false, later: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      get<T>(path)
        .then((r) => { if (!over) got(r); })
        .catch((e: unknown) => { if (!over && connected && !(e instanceof ApiError && e.status === 404)) later = setTimeout(ask, AGAIN_MS); }); // what it said last stands until then
    };
    ask();
    return () => { over = true; clearTimeout(later); };
  }, [path, again, lastTaskEvent, connected]);
}

function useTasks(which: string, again: number): TasksToSee {
  const [got, setGot] = useState<TasksToSee>({ tasks: [], asked: null });
  useAnswer<{ tasks: TaskInfo[] }>(`/api/tasks?${which}&limit=50`, again, (r) => setGot({ tasks: r.tasks, asked: again }));
  return got;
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
