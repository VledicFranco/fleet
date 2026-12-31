// The owner's objectives, as the map and an objective's own page need them: which stand there, in which order, what each is
// part of and which tasks are at work on it. Pure.
import type { DomainBrief, TaskInfo, Workstream } from '@fleet/protocol';
import { domainShown, taskEnded, type DomainShown } from '../kit/index.ts';

export interface Objective {
  workstream: Workstream;
  domain: DomainShown | null;
  /** What it is part of, while that is open. */
  parent: Workstream | null;
  /** Those at work on it (`tasksOn`). */
  tasks: TaskInfo[];
}

/**
 * The tasks that go on and are linked to it or to one of its open to-dos (and theirs). A to-do has no card on the map: whoever works on one is seen to work on
 * what it is part of, or nowhere. A part that is an objective itself has a card of its own and says it there.
 */
export function tasksOn(w: Workstream, open: readonly Workstream[], tasks: readonly TaskInfo[]): TaskInfo[] {
  const of = new Set([w]);
  for (const x of of) for (const p of open) if (p.parent === x.id && p.todo !== undefined) of.add(p); // it grows as it is walked, and a ring adds nothing new
  return tasks.filter((t) => !taskEnded(t) && [...of].some((x) => x.tasks?.includes(t.id)));
}

/**
 * The open ones, each followed by its parts, by age and never by what was touched last: so a card keeps its place. Without the
 * to-dos (A-13), which stand on a list and not on the map. One whose parent is closed or not known, or that is in a ring of
 * parents (no hub writes one), stands as if it had none.
 */
export function objectivesOf({ workstreams, tasks, domains }: { workstreams: readonly Workstream[]; tasks: readonly TaskInfo[]; domains?: readonly DomainBrief[] }): Objective[] {
  const known = new Map(workstreams.filter((w) => !w.closed).map((w) => [w.id, w]));
  const all = [...known.values()], open = all.filter((w) => w.todo === undefined).sort((a, b) => a.id - b.id), stand = new Set<Workstream>();
  const put = (w: Workstream): void => {
    if (stand.has(w)) return;
    stand.add(w);
    for (const part of open) if (part.parent === w.id) put(part);
  };
  const above = (w: Workstream) => (w.parent === undefined || w.parent === w.id ? undefined : known.get(w.parent));
  for (const w of open) { const p = above(w); if (!p || p.todo !== undefined) put(w); }
  for (const w of open) put(w);
  return [...stand].map((w) => ({ workstream: w, domain: domainShown(w, domains), parent: above(w) ?? null, tasks: tasksOn(w, all, tasks) }));
}
