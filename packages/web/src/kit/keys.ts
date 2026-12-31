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
/** What the field stands in, with all that is beside it: what is pressed or has the focus in there leaves the words in that field. */
let place: HTMLElement | null = null;
/**
 * What says that all in it is there for what is written in it (a prompt box with its buttons, a form): a press on any of it leads the words to its field, written in before or not. Of
 * several fields that is the one written in last, and before that none: nobody knows which was meant. It says so only as long as its field is ever written in again.
 */
const WRITES = '[data-writes]';
/** What stands in such a place and is there for a field elsewhere, by its selector (the terminal's keys, over the prompt box): who was writing in that one goes on there. */
const KEYS_OF = '[data-keys-of]';
/**
 * Whether more is to be written in that place: its field was written in, or something beside it was pressed. Not so once a form was sent or a button of it pressed, for that may close it: then its owner is done with it.
 */
let goesOn = false;
const nowhere = (): void => { last = place = null; goesOn = false; };
/** Whether that field is no more, or takes no words ever again, as an ended session's: it is off, and its place says no more that it is written in. */
const isGone = (field: HTMLElement): boolean => !field.isConnected || field.hidden || ((field as HTMLInputElement).disabled && !field.closest(WRITES));
/** Whether the field went in the middle of what was written in it: for a moment yet the rest of that is no shortcut, a «/» or a space in it neither. */
export const wordsLost = (): boolean => last !== null && goesOn && isGone(last) && Date.now() - at < GONE_MS;
/** Whether what was pressed leads the words somewhere, and from now on they go there. */
function leads(pressed: EventTarget | null): boolean {
  const to = pressed as HTMLElement | null, keys = to?.closest?.<HTMLElement>(KEYS_OF), all = to?.closest?.<HTMLElement>(WRITES);
  if (keys && last?.matches(keys.dataset.keysOf!)) { place = keys; goesOn = true; return true; }
  const tab = to?.closest?.<HTMLElement>(HER_TAB);
  if (tab) { last = null; place = tab; goesOn = true; return true; } // her line may be drawn only since that press: it is looked for as the letter comes (`leftIn`)
  if (!all) return false;
  if (!last || !all.contains(last)) { const fields = [...all.querySelectorAll<HTMLElement>('input, textarea')].filter(takesLetters); last = fields.length === 1 ? fields[0] : null; }
  place = all;
  goesOn = !all.matches('form');
  return true;
}
/** The place that was pressed last, until another was, and what had the focus as it was, until the focus went anywhere. */
let pressedIn: HTMLElement | null = null, stayed: Element | null = null;
/**
 * Whether the focus there is still in that place: on something in it; or, after a press in it, on what it stands in itself, where Safari puts it, which gives no button
 * the keys, and every browser does for a button that is off; or where it was, for a press that moves no focus.
 */
const isBeside = (on: Element): boolean => place !== null && (place.contains(on) || (place === pressedIn && (on === stayed || on.contains(place))));
/**
 * On a button beside a field: who writes in that field keeps the keys as they press it, and on a phone the keyboard. For nobody else: where the focus stays elsewhere, the browser says so
 * again as its window has the keys back (a picker was closed), and that ends what the press began.
 */
export const keepsKeys = (e: { currentTarget: Element; preventDefault: () => void }): void => { const on = document.activeElement; if (takesLetters(on) && e.currentTarget.closest(WRITES)?.contains(on)) e.preventDefault(); };
/** The field the page itself brought the owner to, until they sent something from it or went there themselves. */
let brought: HTMLElement | null = null;

/**
 * The field the owner is still writing in, for all they know, though the focus is not there: they pressed the button beside it, which may be
 * off or gone by now, or the field itself went off while it works. What they write next is meant for it, and no shortcut. `null`: nothing takes
 * the words. That is so in a form of several fields that nobody wrote in yet, while it stands there; and for a moment where the field itself went in the middle of a sentence: a session
 * ended, Lysica asks something and her line or the tab beside it gives way (then it is the line that came in its place, if one did). A switch takes none, nor leads them on.
 */
export const leftIn = (): HTMLElement | null | undefined => {
  const on = document.activeElement;
  if (!place || (on !== null && on !== document.body && (!isBeside(on) || (typing(on) && !takesLetters(on))))) return undefined;
  if (!last) return !place.isConnected ? undefined : place.matches(HER_TAB) ? herLine() ?? undefined : null;
  if (!isGone(last)) return last;
  return (last.matches(HERS) ? herLine() : null) ?? (wordsLost() ? null : undefined);
};
/** Whether that key is part of what is being written, for what `leftIn` gave: a «/» too, which leads to her line from anywhere else. */
export const isWord = (e: Parameters<typeof writes>[0], left: HTMLElement | null | undefined): boolean => writes(e) || (e.key === '/' && (left ? left !== herLine() : wordsLost()));

/** A line goes, hers or an ended session's: she may have thought for long before she asks, and only now is there none for the words. */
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
  brought = null;
  nowhere();
  field.blur();
  return true;
};

/** Follows which field is written in, or pressed beside. A press or a focus outside its place ends it, and so does Esc outside a field, or another page gone to. What it returns ends that. */
export function followWriting(): () => void {
  /** Whether it is a field words are written in: a list to choose from is none, nor is one that is off, where Safari leaves the focus for a moment. */
  const wrote = (e: Event) => { const t = e.target as HTMLInputElement, is = takesLetters(t) && t.tagName !== 'SELECT' && !t.disabled; if (is) { const all = t.closest<HTMLElement>(WRITES); last = t; place = all ?? t.parentElement; goesOn = all !== null; at = Date.now(); } return is; };
  const went = (e: Event) => { stayed = null; if (!wrote(e) && !isBeside(e.target as Element)) nowhere(); };
  const beside = (e: Event) => { leads(e.target); };
  const pressed = (e: Event) => {
    brought = null; at = Date.now();
    if (!leads(e.target) && (!place?.contains(e.target as Node) || (last && isGone(last)))) nowhere(); // who presses where a session's box is off for good has seen that
    pressedIn = place; stayed = document.activeElement;
  };
  const sent = (e: Event) => { if (last && (e.target as HTMLElement).contains(last)) goesOn = false; };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !composes(e) && e.target === brought)) brought = null;
    if (e.key === 'Escape' && !takesLetters(e.target)) nowhere();
    if (writes(e) && !wrote(e)) { if (leftIn() === undefined) nowhere(); else at = Date.now(); } // a letter that comes too late is a shortcut, and so is every one after it
  };
  const on: [string, (e: never) => void][] = [['hashchange', nowhere], ['focusin', went], ['pointerdown', pressed], ['click', beside], ['submit', sent], ['keydown', key]]; // (a click without a press is the keyboard's)
  for (const [what, fn] of on) window.addEventListener(what, fn as EventListener, true);
  return () => { for (const [what, fn] of on) window.removeEventListener(what, fn as EventListener, true); };
}
