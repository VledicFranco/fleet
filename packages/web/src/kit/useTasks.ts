// The tasks, asked again at each event of one, as the hub is back and after an answer that failed: those that go on, for a session's page, and with them those that ended and the
// owner has yet to see that (A-25), for the canvas, which draws them, the tray, which takes the ones that wait for the owner, and the list, which names them all.
import { useMemo, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { useAnswer } from './useAnswer.ts';

/**
 * `asked`: with which `again` these came; null: none did yet. `known`: they are the hub's answer to what was asked last, by the rule of known.ts: not before the
 * first answer since the page was opened, seen again (`again` changed) or the hub came back, and not while an asking newer than the answer that stands has
 * failed, has run out, or has been out for more than 2 s.
 */
export interface TasksToSee { tasks: TaskInfo[]; asked: number | null; known: boolean }

/** What tells the page that what the hub says of the tasks is another. */
const TASKS = ['task.'] as const;

function useTasks(which: string, again: number): TasksToSee {
  const [got, setGot] = useState<Omit<TasksToSee, 'known'>>({ tasks: [], asked: null });
  const known = useAnswer<{ tasks: TaskInfo[] }>(`/api/tasks?${which}&limit=50`, TASKS, (r) => setGot({ tasks: r.tasks, asked: again }), { again });
  return useMemo(() => ({ ...got, known }), [got, known]);
}

/** One task, whatever became of it and whoever saw that; null: none is asked for, or the hub has not said it. */
export function useTask(id: number | undefined): TaskInfo | null {
  const [got, setGot] = useState<TaskInfo | null>(null);
  useAnswer<TaskInfo>(id === undefined ? null : `/api/tasks/${id}`, TASKS, setGot);
  return got && got.id === id ? got : null;
}

export const useActiveTasks = (): TaskInfo[] => useTasks('active=1', 0).tasks;
/** Those that go on, then those whose end the owner has yet to see, on whichever device: the hub knows (`endUnseen`, @fleet/protocol). `again`: asked once more as it changes. */
export const useTasksToSee = (again = 0): TasksToSee => useTasks('active=1&unseen=1', again);
