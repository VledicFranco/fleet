// The tasks the canvas draws (A-25, ADR-041): those that go on, and those that ended, from then until the owner has seen it. Seen is her newest reply they had in sight on any
// device (`endUnseen`, @fleet/protocol). Her sentence on it stands in sight as the page opens, so that comes at once: the card stays with it until the owner next looks elsewhere
// (a page over the canvas, another tab, «Show everything»), as what ended leaves its place until then (UX.md rule 13). As they come back to the page what stood there stands there until
// the hub has answered, however long that takes: only what that answer no longer has goes, for another device showed it. A card taken away meanwhile would say that nothing of it waits.
import { useMemo, useRef } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { endUnseen } from '@fleet/protocol/browser';
import { taskEnded, useTasksToSee } from '../kit/index.ts';
import { seenReply } from '../lysica/index.ts';

/**
 * `tidied`: another number each time the holes on the canvas are closed. `shown`: this tab is the one looked at. `look`: another one once the hub has said, for each time the owner
 * comes to the page, what ended that they have yet to see: the cards are placed then, with that first (scene.ts), and each keeps its place from there. `known`: these are
 * the hub's answer to the last asking (kit useTasks): until they are, the page does not know whether a task waits for the owner's yes.
 */
export function useTasksDrawn(tidied: number, shown: boolean): { tasks: TaskInfo[]; look: number | null; known: boolean } {
  const looked = useRef({ shown, times: 0 });
  if (looked.current.shown !== shown) looked.current = { shown, times: looked.current.times + 1 };
  const { times } = looked.current, { tasks, asked, known } = useTasksToSee(times);
  const seen = useMemo(() => seenReply(), [tidied, times]);
  const stay = useRef<{ tasks: readonly TaskInfo[]; asked: number | null }>({ tasks: [], asked: null });
  const drawn = useMemo(() => {
    // What the hub gives no more stays only under the owner's eyes: not while they are away, nor over its first answer since they are back.
    const were = shown && asked === stay.current.asked ? stay.current.tasks.filter((t) => !tasks.some((x) => x.id === t.id)) : [];
    stay.current = { tasks: [...tasks.filter(taskEnded), ...were].filter((t) => endUnseen(t, seen)), asked };
    return [...tasks.filter((t) => !taskEnded(t)), ...stay.current.tasks];
  }, [tasks, asked, shown, seen]);
  return { tasks: drawn, look: asked, known };
}
