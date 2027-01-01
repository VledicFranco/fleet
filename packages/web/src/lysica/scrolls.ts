// What a key does to a conversation that is read (reading.tsx).

export type Pressed = Pick<globalThis.KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'defaultPrevented'> & { target: EventTarget | null };

/** Which way a key scrolls the conversation it is pressed in, or null. On a button in there Space is the button's, and the others scroll all the same; in a field each is the field's. With Ctrl, Alt or Cmd only the arrows, and Ctrl with Home and End, as one system or the other has them. */
export function scrolls(e: Pressed): 'up' | 'down' | null {
  const way = /^(PageUp|Home|ArrowUp)$/.test(e.key) || (e.key === ' ' && e.shiftKey) ? 'up' : /^(PageDown|End|ArrowDown| )$/.test(e.key) ? 'down' : null;
  const free = !(e.ctrlKey || e.altKey || e.metaKey) || /^Arrow/.test(e.key) || (e.ctrlKey && /^(Home|End)$/.test(e.key));
  return way && free && !e.defaultPrevented && !(e.target as Element).closest(`input, textarea, select${e.key === ' ' ? ', button, summary' : ''}`) ? way : null;
}
