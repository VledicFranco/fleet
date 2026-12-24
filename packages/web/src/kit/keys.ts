// What a key is meant for (UX.md «Keyboard»): written in a field, said to Lysica on her page, or a shortcut.
import type { MouseEvent } from 'react';

/** Whether a key pressed there belongs to the field it is pressed in, and is no shortcut. */
export const typing = (at: EventTarget | null): boolean => {
  const t = at as HTMLElement | null;
  return !!t && (t.matches('input, textarea, select') || t.isContentEditable);
};

/** Whether a key writes something. Not Space, which is held to talk, nor /, which leads to the line. An accent that waits for its letter does. */
export const writes = (key: string): boolean => (key.length === 1 && key !== ' ' && key !== '/') || key === 'Dead';

/**
 * A click on the button beside a line leaves the owner in the line: the button goes off, or goes, as it is pressed, and what they
 * write next would be typed at the page, whose keys open and close things. Not a finger's, whose keyboard would come up over the answer.
 */
export const writeOn = (e: MouseEvent, line: HTMLElement | null): void => {
  if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') line?.focus();
};
