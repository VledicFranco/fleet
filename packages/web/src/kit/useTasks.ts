// The active tasks (RFC 002 A-4), re-read whenever a task event reaches the live store. One reader for the fleet
// page: its decision cards take the ones that wait for the owner, its Tasks panel the ones still running.
import { useEffect, useMemo, useState } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { get } from '../data/index.ts';
import { useFleet } from './route.ts';

export function useActiveTasks(): TaskInfo[] {
  const fleet = useFleet();
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const lastTaskEvent = useMemo(() => {
    for (let i = fleet.events.length - 1; i >= 0; i--) if (fleet.events[i].kind.startsWith('task.')) return fleet.events[i].id;
    return 0;
  }, [fleet.events]);
  useEffect(() => {
    let cancelled = false;
    get<{ tasks: TaskInfo[] }>('/api/tasks?active=1&limit=50')
      .then((r) => { if (!cancelled) setTasks(r.tasks); })
      .catch(() => { /* a hub without tasks: nothing to show */ });
    return () => { cancelled = true; };
  }, [lastTaskEvent]);
  return tasks;
}
