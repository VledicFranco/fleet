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

// Where words belong whose field has not the focus, or is there no more. The rule (UX.md, «Keyboard»; the table in keys.test.ts): they go on in the field they were written in, for as long as nothing else
// was gone to. While it only works they go nowhere, until it is on again. Where it is hidden, gone or off for good, the rest of a sentence goes nowhere for 10 s after its owner was last at it; then a letter
// is a shortcut again, and at once after a press or Esc.

/** So long the rest of a sentence is no shortcut where its field takes no words any more. */
const REST_MS = 10_000;
/** Letters no further apart than this are one sentence: each that goes nowhere begins that time anew. One that comes alone does not. */
const SENTENCE_MS = 2_000;

/** The field words were written in last, until something else was gone to. */
let last: HTMLElement | null = null;
/** What it stands in, with all that is beside it: what is pressed or has the focus in there leaves the words in that field. */
let place: HTMLElement | null = null;
/** When its owner was last at it: wrote there, pressed something beside it, or had it go from under them with words in it. */
let at = 0;
/** Its owner is done with it as soon as it goes: a dialog is closed by who is in it, a form was sent, or a button of it pressed that may close it, and what a key under a terminal answered is answered. */
let over = false;
/** What has the focus after a press in that place, where that is not in it: what the browser gives it to (Safari gives no button the keys, and none does one that is off) or left it on. */
let rests: Element | null = null;
/** The field that was seen to take no words any more. */
let went: HTMLElement | null = null;

/**
 * What says that all in it is there for what is written in it (a prompt box with its buttons, a form): a press on any of it leads the words to its field, written in before or not. Of
 * several fields that is the one written in last, and before that none: nobody knows which was meant. It says so only as long as its field is ever written in again.
 */
const WRITES = '[data-writes]';
/** What stands in such a place and is there for a field elsewhere, by its selector (the terminal's keys, over the prompt box): who was writing in that one goes on there. */
const KEYS_OF = '[data-keys-of]';

const nowhere = (): void => { last = place = rests = null; over = false; };
const isGone = (field: HTMLElement): boolean => !field.isConnected || field.hidden;
/** Whether it takes no words now, for good or for as long as it works. */
const isOff = (field: HTMLElement): boolean => isGone(field) || (field as HTMLInputElement).disabled;
/** Whether what was pressed leads the words somewhere, and from now on they go there. */
function leads(pressed: EventTarget | null): boolean {
  const to = pressed as HTMLElement | null, keys = to?.closest?.<HTMLElement>(KEYS_OF), all = to?.closest?.<HTMLElement>(WRITES), tab = to?.closest?.<HTMLElement>(HER_TAB);
  if (keys && last?.matches(keys.dataset.keysOf!)) { place = keys; over = true; }
  else if (tab) { last = herLine(); place = tab; over = false; }
  else if (all) {
    const fields = last && all.contains(last) ? [last] : [...all.querySelectorAll<HTMLElement>('input, textarea')].filter(takesLetters), field = fields.length === 1 ? fields[0] : null;
    if (field && isGone(field)) return false;
    last = field; place = all;
    over = all.matches('form') && !!to!.closest('button');
  } else return false;
  at = Date.now();
  went = last && isOff(last) ? last : null;
  return true;
}
/** Whether the focus there is still in that place, or where a press in it left it. */
const isBeside = (on: Element): boolean => place !== null && (place.contains(on) || on === rests);
/** After each change of the page: what became of that field. Nothing that draws one has to tell. */
function changed(): void {
  // Her line, drawn since the press on the tab of her conversation.
  if (last === null && place?.matches(HER_TAB)) last = herLine();
  if (last === null) return;
  // Drawn anew, as she is started again, it is the same one.
  if (last.matches(HERS) && !last.isConnected) last = herLine() ?? last;
  if (over && (isGone(last) || !place!.isConnected)) { nowhere(); return; }
  const off = isOff(last);
  // It goes in the middle of something where it held words, or gives way and stays on the page. Empty and taken away, it went with what it was for: its message was sent, and the session has ended.
  if (off && went !== last && (last.isConnected || (last as HTMLInputElement).value.trim())) at = Date.now();
  went = off ? last : null;
}
/**
 * On a button beside a field: who writes in that field keeps the keys as they press it, and on a phone the keyboard. For nobody else: where the focus stays elsewhere, the browser says so
 * again as its window has the keys back (a picker was closed), and that ends what the press began.
 */
export const keepsKeys = (e: { currentTarget: Element; preventDefault: () => void }): void => { const on = document.activeElement; if (takesLetters(on) && e.currentTarget.closest(WRITES)?.contains(on)) e.preventDefault(); };
/** The field the page itself brought the owner to, until they sent something from it or went there themselves. */
let brought: HTMLElement | null = null;

/**
 * The field the owner is still writing in, for all they know, though the focus is not there: they pressed the button beside it, which may be off or gone by now. What they write next is meant for it,
 * and no shortcut. `null`: nothing takes the words, and they are none either: the field is off or gone, or it is a form of several that nobody wrote in yet. A switch takes none, nor leads them on.
 */
export const leftIn = (): HTMLElement | null | undefined => {
  const on = document.activeElement;
  if (!place || (on !== null && on !== document.body && (!isBeside(on) || (typing(on) && !takesLetters(on))))) return undefined;
  if (last && !isOff(last)) return last;
  if (last && !isGone(last) && last.closest(WRITES)) return null; // it only works: what is written while it does is meant for it, however long that takes
  return (last || (place.isConnected && !place.matches(HER_TAB))) && Date.now() - at < REST_MS ? null : undefined;
};
/** Whether that key is part of what is being written, for what `leftIn` gave: a «/» too, which leads to her line from anywhere else. */
export const isWord = (e: Parameters<typeof writes>[0], left: HTMLElement | null | undefined): boolean => writes(e) || (e.key === '/' && (left === null || (left !== undefined && left !== herLine())));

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

/** Follows which field is written in, or pressed beside. What it returns ends that. */
export function followWriting(): () => void {
  /** Whether it is a field words are written in: a list to choose from is none, nor is one that takes none now, where a browser leaves the focus for a moment. */
  const wrote = (e: Event) => {
    const t = e.target as HTMLInputElement, is = takesLetters(t) && t.tagName !== 'SELECT' && !isOff(t);
    if (is) { const all = t.closest<HTMLElement>(WRITES); last = t; place = all ?? t.parentElement; over = all === null; rests = went = null; at = Date.now(); }
    return is;
  };
  const focused = (e: Event) => { const on = e.target as Element; if (wrote(e) || place?.contains(on)) return; if (rests !== null && on.contains(place)) rests = on; else nowhere(); };
  const beside = (e: Event) => { leads(e.target); };
  const pressed = (e: Event) => {
    brought = null;
    if (!leads(e.target) && (!place?.contains(e.target as Node) || (last && isOff(last)))) nowhere(); // who presses beside a field that went has seen that
    else rests = document.activeElement;
  };
  const sent = (e: Event) => { if (last && (e.target as HTMLElement).contains(last)) over = true; };
  /** When a letter was pressed last, also one that went nowhere. */
  let letter = 0;
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !composes(e) && e.target === brought)) brought = null;
    if (e.key === 'Escape' && (!takesLetters(e.target) || isOff(e.target as HTMLElement))) nowhere();
    const now = Date.now(), goesOn = now - letter < SENTENCE_MS, is = !e.repeat && (writes(e) || e.key === ' ' || e.key === '/');
    if (is) letter = now;
    if (wrote(e) || !is) return;
    if (goesOn) at = now; // before it is asked where this one goes: no word is cut in two where the time ends
    if (leftIn() === undefined) nowhere(); // it came too late: a shortcut, and so is every one after it
  };
  const changes = new MutationObserver(changed);
  changes.observe(document, { subtree: true, childList: true, attributeFilter: ['disabled', 'hidden'] });
  const on: [string, (e: never) => void][] = [['hashchange', nowhere], ['focusin', focused], ['pointerdown', pressed], ['click', beside], ['submit', sent], ['keydown', key]]; // (a click without a press is the keyboard's)
  for (const [what, fn] of on) window.addEventListener(what, fn as EventListener, true);
  return () => { changes.disconnect(); for (const [what, fn] of on) window.removeEventListener(what, fn as EventListener, true); };
}
