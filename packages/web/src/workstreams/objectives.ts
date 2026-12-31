// The owner's objectives, as the map and an objective's own page need them: which stand there, in which order, what each is
// part of and which tasks are at work on it. Pure.
import type { DomainBrief, TaskInfo, Workstream } from '@fleet/protocol';
import { domainShown, taskEnded, type DomainShown } from '../kit/index.ts';

export interface Objective {
  workstream: Workstream;
  domain: DomainShown | null;
  /** What it is part of, while that is open. */
  parent: Workstream | null;
  /** The tasks linked to it that go on. */
  tasks: TaskInfo[];
}

/**
 * The open ones, each followed by its parts, by age and never by what was touched last: so a card keeps its place. Without the
 * to-dos (A-13), which stand on a list and not on the map. One whose parent is closed or not known, or that is in a ring of
 * parents (no hub writes one), stands as if it had none.
 */
export function objectivesOf({ workstreams, tasks, domains }: { workstreams: readonly Workstream[]; tasks: readonly TaskInfo[]; domains?: readonly DomainBrief[] }): Objective[] {
  const known = new Map(workstreams.filter((w) => !w.closed).map((w) => [w.id, w]));
  const open = [...known.values()].filter((w) => w.todo === undefined).sort((a, b) => a.id - b.id), stand = new Set<Workstream>();
  const put = (w: Workstream): void => {
    if (stand.has(w)) return;
    stand.add(w);
    for (const part of open) if (part.parent === w.id) put(part);
  };
  const above = (w: Workstream) => (w.parent === undefined || w.parent === w.id ? undefined : known.get(w.parent));
  for (const w of open) { const p = above(w); if (!p || p.todo !== undefined) put(w); }
  for (const w of open) put(w);
  const going = tasks.filter((t) => !taskEnded(t));
  return [...stand].map((w) => ({ workstream: w, domain: domainShown(w, domains), parent: above(w) ?? null, tasks: going.filter((t) => w.tasks?.includes(t.id)) }));
}
