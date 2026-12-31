// What a key is meant for (UX.md «Keyboard»): written in a field, words for a field the focus is off, or a shortcut of the page.
import { flushSync } from 'react-dom';

const SWITCH = 'input:is([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="file"])';

/** Whether the focus is on something that is filled in: there no key is a shortcut, on a switch neither. */
export const typing = (at: EventTarget | null): boolean => {
  const t = at as HTMLElement | null;
  return !!t && (t.matches('input, textarea, select') || t.isContentEditable);
};
/** Whether a letter pressed there is taken there: a switch takes none. */
export const takesLetters = (at: EventTarget | null): boolean => typing(at) && !(at as HTMLElement).matches(SWITCH);

/** Whether a key writes something: also an accent that waits for its letter, and what Option gives on a Mac. Not Space, which is held to talk, nor /, which leads to the line to Lysica. */
export const writes = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean => !e.ctrlKey && !e.metaKey
  && (e.key === 'Dead' || (e.key.length === 1 && e.key !== ' ' && e.key !== '/' && !(e.altKey && /^[a-z0-9]$/i.test(e.key))));

/** Whether a key belongs to the word a keyboard offers or is putting together (a suggestion, an accent, Japanese): Enter takes that word and Esc puts it away. Safari tells of that key once the word is in, by 229 alone. */
export const composes = (e: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean => e.isComposing || e.keyCode === 229;

/** The line to Lysica, in her conversation beside the canvas: null while it is not there, or gives way to what she waits for. */
export const herLine = (): HTMLElement | null => { const line = document.querySelector<HTMLElement>(`${HERS}:not([hidden])`); return inSight(line) ? line : null; };
/** Whether it is drawn: under a page that lies over the conversation, or the open tray on a phone, what is in it is there and is neither seen nor pressed. */
export const inSight = (e: HTMLElement | null): e is HTMLElement => e !== null && getComputedStyle(e).visibility !== 'hidden';
const HERS = '[data-testid="lys-input"]', HER_TAB = '[data-testid="lys-tab-chat"]';
/** Her line where another tab of her conversation is open over it: the conversation's own tab is opened, as a press on it does, and the line is the one drawn
 *  then. Null where her conversation is out of sight, has no tabs (she is not running, her line stands alone) or she takes no words. */
export const herLineUnder = (): HTMLElement | null => {
  const tab = document.querySelector<HTMLElement>(HER_TAB);
  if (!inSight(tab) || tab.getAttribute('aria-selected') === 'true') return null;
  flushSync(() => tab.click());
  return herLine();
};
/** Her address was opened before her line was there (the page had not heard of her yet, she was waking): what gives it the keys once it is. */
let awaited: (() => void) | null = null;
export const awaitLine = (then: (() => void) | null): void => { awaited = then; };
/** Her line where it takes words now: one that is drawn but off (she is starting, with a draft in it) is waited for like one that is not there. */
export const herLineOpen = (): HTMLElement | null => { const line = herLine() as HTMLTextAreaElement | null; return line && !line.disabled ? line : null; };
/** Her line is drawn: lysica/Composer.tsx says so each time it has drawn. */
export const lineIsThere = (): void => { const then = awaited; if (then && herLineOpen()) { awaited = null; then(); } };
/** So long after it went, or after the last word or press, what is written is still meant for a line that has gone. */
const GONE_MS = 10_000;

/** The field words were written in last, until something else was gone to, with when that was. */
let last: HTMLElement | null = null, at = 0;
/** What says that all in it is there for the one field in it (a session's prompt box and its terminal's keys): a press on any of it leads the words to that field, written in before or not. */
const WRITES = '[data-writes]';
const fieldBeside = (pressed: EventTarget | null): HTMLElement | null => (pressed as HTMLElement | null)?.closest?.(WRITES)?.querySelector('textarea') ?? null;
/** What the field stands in, with what is beside it. */
const row = () => last?.closest<HTMLElement>(WRITES) ?? last?.parentElement ?? null;
/** The row that was pressed last, until another place was. */
let pressedIn: HTMLElement | null = null;
/**
 * Whether the focus there is still in that row: on something in it, or on what the row itself stands in, after a press in the row. There Safari puts it, which gives no button
 * the keys, and every browser does for a button that is off.
 */
const isBeside = (on: Element): boolean => { const r = row(); return r !== null && (r.contains(on) || (r === pressedIn && on.contains(r))); };
/** The field the page itself brought the owner to, until they sent something from it or went there themselves. */
let brought: HTMLElement | null = null;

/**
 * The field the owner is still writing in, for all they know, though the focus is not there: they pressed the button beside it, which may be
 * off or gone by now, or the field itself went off while it works. What they write next is meant for it, and no shortcut. The line to Lysica
 * goes while she asks something or is out of reach: then it is the one that came in its place, or `null`, and nothing takes the words.
 */
export const leftIn = (): HTMLElement | null | undefined => {
  const on = document.activeElement;
  if (!last || (on !== null && on !== document.body && !isBeside(on))) return undefined;
  if (last.isConnected && !last.hidden) return last;
  return last.matches(HERS) ? herLine() ?? (Date.now() - at < GONE_MS ? null : undefined) : undefined;
};

/** The line to Lysica goes: she may have thought for long before she asks, and only now is there none for the words. */
export const lineGoes = (): void => { at = Date.now(); };

/** Takes what is being written into that field, at its end: a line nobody was in yet would take it in front of what stands there. `asked`: the owner pressed the key that goes there.
 *  `still`: nothing scrolls for it, for what stands over the line may be a question; the first letter brings it into sight, with the buttons beside it. */
export const writeOn = (field: HTMLElement, asked = false, still = false): void => {
  field.focus({ preventScroll: still });
  if (still) field.addEventListener('input', () => { (field.parentElement ?? field).scrollIntoView({ block: 'nearest' }); }, { once: true });
  if (field.tagName === 'TEXTAREA') { const { value } = field as HTMLTextAreaElement; (field as HTMLTextAreaElement).setSelectionRange(value.length, value.length); }
  brought = asked ? null : field;
};

/** Whether the keys are in that field only because the page put them there, and nothing is written in it: its owner is not writing. */
export const onlyBrought = (field: Element | null): boolean => field !== null && field === brought && !(field as HTMLTextAreaElement).value;

/** Esc in a field the page brought the owner to gives the focus back, and that is all it does. Whether it did. */
export const giveBack = (field: HTMLElement | null): boolean => {
  if (!field || brought !== field) return false;
  brought = last = null;
  field.blur();
  return true;
};

/** Follows which field is written in, or pressed beside. A press or a focus outside its row ends it, and so does Esc outside a field, or another page gone to. What it returns ends that. */
export function followWriting(): () => void {
  /** Whether it is a field words are written in: a list to choose from is none. */
  const wrote = (e: Event) => { const t = e.target as HTMLElement, is = takesLetters(t) && t.tagName !== 'SELECT'; if (is) { last = t; at = Date.now(); } return is; };
  const went = (e: Event) => { if (!wrote(e) && !isBeside(e.target as Element)) last = null; };
  const beside = (e: Event) => { last = fieldBeside(e.target) ?? last; };
  const pressed = (e: Event) => {
    brought = null; at = Date.now();
    beside(e);
    if (!row()?.contains(e.target as Node)) last = null;
    pressedIn = row();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !composes(e) && e.target === brought)) brought = null;
    if (e.key === 'Escape' && !takesLetters(e.target)) last = null;
    if (writes(e) && !wrote(e)) { if (leftIn() === undefined) last = null; else at = Date.now(); } // a letter that comes too late is a shortcut, and so is every one after it
  };
  const gone = () => { last = null; };
  const on: [string, (e: never) => void][] = [['hashchange', gone], ['focusin', went], ['pointerdown', pressed], ['click', beside], ['keydown', key]]; // (a click without a press is the keyboard's)
  for (const [what, fn] of on) window.addEventListener(what, fn as EventListener, true);
  return () => { for (const [what, fn] of on) window.removeEventListener(what, fn as EventListener, true); };
}
