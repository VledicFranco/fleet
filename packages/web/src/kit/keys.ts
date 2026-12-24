// What a key is meant for (UX.md «Keyboard»): written in a field, words for a field the focus fell off, or a shortcut of the page.

const FIELD = 'textarea, select, input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="file"])';

/** Whether a key pressed there belongs to the field it is pressed in, and is no shortcut. */
export const typing = (at: EventTarget | null): boolean => {
  const t = at as HTMLElement | null;
  return !!t && (t.matches(FIELD) || t.isContentEditable);
};

/** Whether a key writes something: also an accent that waits for its letter, and what Option gives on a Mac. Not Space, which is held to talk, nor /, which leads to the line to Lysica. */
export const writes = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean => !e.ctrlKey && !e.metaKey
  && (e.key === 'Dead' || (e.key.length === 1 && e.key !== ' ' && e.key !== '/' && !(e.altKey && /^[a-z0-9]$/i.test(e.key))));

/** The field that was written in last, until something else was gone to, and what stands beside it. */
let last: HTMLElement | null = null;
const row = () => last?.parentElement ?? null;
/** The field the page itself brought the focus to, for as long as nothing was sent from it. */
let brought: HTMLElement | null = null;

/**
 * The field the owner is still writing in, for all they know, though the focus is not there: they pressed the button beside it, which may be
 * off or gone by now, or the field itself went off while it works. What they write next is meant for it, and no shortcut.
 */
export const leftIn = (): HTMLElement | null => {
  const at = document.activeElement;
  return last?.isConnected && (at === document.body || row()?.contains(at)) ? last : null;
};

/** Takes what is being written into that field, at its end: a line nobody was in yet would take it in front of what stands there. `asked`: the owner pressed the key that goes there. */
export const writeOn = (field: HTMLElement, asked = false): void => {
  field.focus();
  if (field.tagName === 'TEXTAREA') { const { value } = field as HTMLTextAreaElement; (field as HTMLTextAreaElement).setSelectionRange(value.length, value.length); }
  brought = asked ? null : field;
};

/** Esc in a field the page brought the owner to gives the focus back first, and does nothing else. Whether it did. */
export const giveBack = (field: HTMLElement | null): boolean => {
  if (!field || brought !== field) return false;
  field.blur();
  return true;
};

/** Follows which field is written in. A press or a focus outside its row ends it, and so does Esc. What it returns ends that. */
export function followWriting(): () => void {
  const went = (e: Event) => { const t = e.target as HTMLElement; if (typing(t)) last = t; else if (!row()?.contains(t)) last = null; };
  const left = (e: Event) => { if (e.target === brought) brought = null; };
  const pressed = (e: Event) => { left(e); if (!row()?.contains(e.target as Node)) last = null; };
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter') left(e); if (e.key === 'Escape') last = null; };
  const on: [string, (e: never) => void][] = [['focusin', went], ['focusout', left], ['pointerdown', pressed], ['keydown', key]];
  for (const [what, fn] of on) window.addEventListener(what, fn as EventListener, true);
  return () => { for (const [what, fn] of on) window.removeEventListener(what, fn as EventListener, true); };
}
