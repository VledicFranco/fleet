// The tasks the canvas draws (A-25, ADR-041): those that go on, and those that ended, from then until the owner has seen it. Seen is her newest reply they had in sight on any
// device (`endUnseen`, @fleet/protocol). Her sentence on it stands in sight as the page opens, so that comes at once: the card stays with it until the owner next looks elsewhere
// (a page over the canvas, another tab, «Show everything»), as what ended leaves its place until then (UX.md rule 13). What another device showed meanwhile is gone as they come back.
import { useMemo, useRef } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { endUnseen } from '@fleet/protocol/browser';
import { taskEnded, useTasksToSee } from '../kit/index.ts';
import { seenReply } from '../lysica/index.ts';

/**
 * `tidied`: another number each time the holes on the canvas are closed. `shown`: this tab is the one looked at. `look`: another one once the hub has said, for each time the owner
 * comes to the page, what ended that they have yet to see: the cards are placed then, with that first (scene.ts), and each keeps its place from there.
 */
export function useTasksDrawn(tidied: number, shown: boolean): { tasks: TaskInfo[]; look: number | null } {
  const looked = useRef({ shown, times: 0 });
  if (looked.current.shown !== shown) looked.current = { shown, times: looked.current.times + 1 };
  const { times } = looked.current, { tasks, asked } = useTasksToSee(times);
  const seen = useMemo(() => seenReply(), [tidied, times]);
  const stay = useRef<readonly TaskInfo[]>([]);
  const drawn = useMemo(() => {
    const now = tasks.filter(taskEnded), were = stay.current.filter((t) => !tasks.some((x) => x.id === t.id));
    // Until the hub has said what the owner saw elsewhere since they were here last, none is drawn: one that goes under their eyes would say that something happened.
    stay.current = asked === times ? [...now, ...were].filter((t) => endUnseen(t, seen)) : [];
    return [...tasks.filter((t) => !taskEnded(t)), ...stay.current];
  }, [tasks, asked, times, seen]);
  return { tasks: drawn, look: asked };
}
