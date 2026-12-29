// Where a session's browser shows (W-2): the chip on its page, which is live while the browser is open and opens the
// view; whether the view is open, which this device remembers and nothing else decides (a browser that opens while the
// owner is on the page moves nothing: the chip moves once); whether it stands in the place of the page's
// conversation or its terminal, where there is room for one (the page's switch names it there: session/ViewSwitch.tsx); the way from the map's mark to the view; and Lysica's, whole in one piece, for a page that gives it no room.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, sessionName, ui, useLocal, useUi } from '../data/index.ts';
import { Icon, Modal, useFleet } from '../kit/index.ts';
import { BrowserView } from './BrowserView.tsx';
import { hasTheKeys, useGoesDriven } from './spent.ts';
import { browsingOf, chipOf, startsWhen, wentWords } from './words.ts';

/** The session whose browser the owner asked to see, from the map, until its page has opened it. */
let asked: string | null = null;
/** The next time that session's page opens, its browser is open on it. */
export const watchBrowser = (sessionId: string): void => { asked = sessionId; };
const takeAsked = (id: string): boolean => { const mine = asked === id; if (mine) asked = null; return mine; };

export interface Pane {
  open: boolean;
  /** There is a browser to go to: one is open, or its view is. */
  offered: boolean;
  /** The owner opens or closes it: that is what the next session's page starts from. */
  show(open: boolean): void;
  /** Out of the place of the rest, for this page alone, before the owner ends the session with it: they need not be told. */
  leave(): void;
  /** Beside what the page shows the picture has the larger share. */
  wide: boolean;
  setWide(wide: boolean): void;
  /** It stands in the place of the conversation or the terminal, where a page has no room for both: the stylesheet decides, and the page's switch looks. */
  over: boolean;
  setOne(one: boolean): void;
}

/** One that is back so soon was not closed: Fleet lost sight of it, and looks for it every two seconds (node browser/browsers.ts). */
const BACK_MS = 10_000;
/** What the owner does on a page. A finger that scrolls went down first, unless it was down already as the browser went. */
const ACTS = ['pointerdown', 'touchmove', 'wheel', 'click', 'keydown', 'input', 'focusin'] as const;

/**
 * Whether a session's page shows its browser. It opens by itself only where the owner left it open last and something is in it, or the map's mark led here.
 * Where the page has to open on its terminal, which alone can answer (`needed`), what is remembered waits until the page's switch has looked (`setOne`): it opens beside
 * the terminal where both have room, and not in its place.
 * One that closes by itself while it stands in the place of the rest leaves that place, and a toast says why: what was under it is there again. Is it back before the
 * owner did anything on the page, and soon, it has that place again. `goOn`: gives the keys a place where what had them went with the browser.
 */
export function usePane(s: SessionInfo | undefined, sessions: readonly SessionInfo[], goOn?: () => void, needed = false): Pane {
  const [last, setLast] = useLocal('browser.open', false);
  const [wide, setWide] = useLocal('browser.wide', false);
  const [one, see] = useState(() => matchMedia('(max-width: 900px)').matches); // until the switch has looked
  const first = (x: SessionInfo | undefined): { id: string | undefined; open: boolean; waits?: boolean } => {
    const led = !!x && takeAsked(x.id), left = !led && !!x && last && browsingOf(x, sessions) !== null;
    return { id: x?.id, open: led || (left && !needed), waits: left && needed };
  };
  const [at, setAt] = useState(() => first(s));
  let now = at;
  if (s?.id !== at.id) { now = first(s); setAt(now); }
  const setOne = (o: boolean): void => { see(o); setAt((a) => (a.waits ? { id: a.id, open: !o } : a)); };
  const browsing = s ? browsingOf(s, sessions) : null, live = browsing !== null, open = now.open && !!s?.browser, over = open && one;
  /** It left its place by itself just now; and whether the owner did anything since, which counts at once: what the hub says next may be drawn before what they did is. */
  const [left, setLeft] = useState(false), acted = useRef(false);
  const was = useRef({ id: s?.id, live, held: false }), what = live ? 'back' : s?.state === 'exited' ? 'ended' : 'closed', holds = browsing?.held ?? false, starts = s ? startsWhen(s, sessions) : '';
  /** What the toast says now, and whether the owner held it as it went. */
  const told = useRef({ what: 'back' as 'closed' | 'ended' | 'back', held: false, starts: '' }), key = `browser ${s?.id}`;
  const stands = () => ui.get().toasts.some((t) => t.key === key);
  const say = (held: boolean) => {
    const words = holds ? null : wentWords(what, sessionName(s!), held, starts);
    told.current = { what, held, starts };
    if (words) ui.went(words.title, words.body, key); else ui.unsay(key);
  };
  useLayoutEffect(() => {
    const before = was.current;
    if (before.id !== s?.id) setLeft(false);
    // For this page alone: what the next one starts from is the owner's word.
    else if (before.live && !live && over) { setAt({ id: s?.id, open: false }); setLeft(true); say(before.held || (stands() && told.current.held)); }
    else if (!before.live && live && left && !acted.current && one) { setAt({ id: s?.id, open: true }); setLeft(false); }
  }, [s?.id, live]);
  useLayoutEffect(() => { was.current = { id: s?.id, live, held: holds }; });
  // The toast says what is so for as long as it stands, whatever the owner is at by then: the browser is there again, or theirs again, or its session ended (one that is
  // stopped loses its browser a moment before that), or the one it had joined did. It goes with the page, which alone knows.
  useLayoutEffect(() => { if ((holds || what !== told.current.what || starts !== told.current.starts) && stands()) say(told.current.held); }, [what, holds, starts]);
  useEffect(() => () => ui.unsay(key), [key]);
  // Whatever the owner presses, types, scrolls or goes to since is what they are at: nothing comes over that.
  useEffect(() => {
    if (!left) return;
    acted.current = false;
    const done = () => { acted.current = true; setLeft(false); }, t = setTimeout(done, BACK_MS);
    for (const act of ACTS) window.addEventListener(act, done, true);
    return () => { clearTimeout(t); for (const act of ACTS) window.removeEventListener(act, done, true); };
  }, [left]);
  // Read as it is drawn: what has the keys is gone from the page before any effect runs.
  const had = !live && hasTheKeys(), owed = useRef(false);
  useLayoutEffect(() => {
    const none = () => (document.activeElement ?? document.body) === document.body;
    if (had) owed.current = true;
    if (owed.current && none()) goOn?.();
    // Still none: what they go on from is under the browser until the next drawing.
    if (!none() || live) owed.current = false;
  });
  const put = (o: boolean) => { setAt({ id: s?.id, open: o }); setLeft(false); };
  return { open, offered: !!s?.browser && (open || live), over, setOne, show: (o) => { put(o); setLast(o); }, leave: () => { if (over) put(false); }, wide, setWide };
}

/** A dot that moves while a browser is open, in the place of the globe. */
const Mark = ({ live, held }: { live: boolean; held: boolean }) => (live ? <i className={`bv-dot${held ? ' held' : ' live'}`} aria-hidden="true" /> : <Icon name="globe" size={13} />);

/** The chip in a session's header: its browser in a word, the site while it is open, and the button that shows it. */
export function BrowserChip({ session: s, node, pane }: { session: SessionInfo; node: string; pane: Pane }) {
  const { sessions } = useFleet();
  const c = chipOf(s, sessions, node);
  if (!c) return null;
  return (
    <span title={`${c.about}. ${pane.open ? 'Close it' : 'Watch it'}`} data-testid="session-browser" data-profile={s.browser?.profile ?? ''} data-site={browsingOf(s, sessions)?.site ?? ''}>
      <button className={`bv-chip${c.live ? ' live' : ''}`} aria-pressed={pane.open} aria-label={`${c.live ? `Its browser is on ${c.text}` : c.text}. ${pane.open ? 'Close the browser' : 'Watch the browser'}`} onClick={() => pane.show(!pane.open)} data-testid="browser-chip">
        <Mark live={c.live} held={c.held} /><span className="chip name">{c.text}</span>
      </button>
    </span>
  );
}

/**
 * What Lysica is looking at, for her own page, in two parts that the page draws where each belongs. Her button, off until it is
 * pressed, stands where the page has room for it and asks no more: it opens her browser over the page with all the view can do.
 */
export function HerBrowserButton({ session: s }: { session: SessionInfo | null | undefined }) {
  const { sessions } = useFleet();
  const c = s ? chipOf(s, sessions, 'her computer') : null;
  // Her button comes with her first page.
  if (!s || !c) return null;
  return (
    <button className={`pill bv-her${c.live ? ' live' : ''}`} onClick={() => ui.open({ kind: 'her-browser' })} title={named('Watch what Lysica is looking at')} data-site={browsingOf(s, sessions)?.site ?? ''} data-testid="her-browser">
      <Mark live={c.live} held={c.held} /> {c.text}
    </button>
  );
}

/**
 * The view her button opens: one of the app's dialogs, as a page's own are. Escape and Back close it and not her page under it,
 * the page's keys wait, and what is under it is out of reach. One dialog shows at a time, as everywhere: another opened from the
 * view (a session to start in her browser) takes its place, and her button brings the view back. The page draws it apart from
 * its button: the part the button stands in may go under an open view (a question folds her conversation to her line, a phone is
 * turned), and a view the owner opened stays until they close it, and says itself what became of the browser.
 */
export function HerBrowserView({ session: s }: { session: SessionInfo | null | undefined }) {
  const open = useUi().dialog?.kind === 'her-browser';
  const here = !!s;
  useGoesDriven(open ? 'her' : null, s?.id);
  // It goes with her page, and with her: a dialog nobody draws would keep the page under it out of reach.
  useEffect(() => { if (open && !here) ui.close(); }, [open, here]);
  useEffect(() => () => { if (ui.get().dialog?.kind === 'her-browser') ui.close(); }, []);
  return s && open ? <Modal title={named('What Lysica is looking at')} icon="globe" onClose={() => ui.close()} wide testId="her-browser-view"><BrowserView key={s.id} session={s} /></Modal> : null;
}
