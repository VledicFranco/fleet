// Writes the end of a linked task on its workstream's timeline (A-21): the hub's own entry, so «finished» is what the
// task's check decided and never somebody's claim. It listens to the hub's events only to know when to look; what it
// writes comes from the task's record. An event can be missed (the task ended on a hub already replaced by this one, or
// the database did not answer), so it also looks after every pass of the task runner.
import type { FleetEvent } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { Workstreams } from './store.ts';

const ENDS: ReadonlySet<string> = new Set(['task.solved', 'task.residual', 'task.canceled']);

/** Listens from now on; what it returns ends that. */
export function followTasks(hub: Hub): () => void {
  const workstreams = new Workstreams(hub.db);
  const write = (f: () => void): void => {
    // On standby the database is the new hub's (ADR-006), and so are the tasks: its runner's next pass finds this end.
    if (hub.handingOver) return;
    // Never into the runner that ended the task.
    try { f(); } catch (err) {
      console.error('[fleet-hub] a workstream could not record the end of its task (tried again):', err instanceof Error ? err.message : err);
    }
  };
  const heard = (e: FleetEvent): void => { if (ENDS.has(e.kind)) write(() => workstreams.finished(Number(e.data?.task))); };
  const ticked = (): void => write(() => workstreams.catchUp());
  hub.bus.on('event', heard);
  hub.bus.on('tasks.ticked', ticked);
  return () => { hub.bus.off('event', heard); hub.bus.off('tasks.ticked', ticked); };
}
