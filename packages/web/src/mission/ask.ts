// From a card of the canvas to the answer it waits for: what waits is answered in the tray alone (UX.md rule 2), so a task's
// card opens the tray at its own question. Mission.tsx, which holds the tray, gives the way there; cards.tsx takes it.
import { createContext } from 'react';
import type { TaskInfo } from '@fleet/protocol';

export const OpenTask = createContext<(t: TaskInfo) => void>(() => undefined);

/** Brings a card of the tray to its top, and the keyboard to it: not to one of its buttons, or an Enter still held would answer. */
export function bring(within: ParentNode | null, key: string): void {
  const card = within?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  if (!card) return;
  card.scrollIntoView({ block: 'start', behavior: 'instant' });
  card.tabIndex = -1;
  card.focus({ preventScroll: true });
}
