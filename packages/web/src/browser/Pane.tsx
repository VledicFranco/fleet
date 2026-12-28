// Where a session's browser shows (W-2): the chip on its page, which is live while the browser is open and opens the
// view; whether the view is open, which this device remembers and nothing else decides (a browser that opens while the
// owner is on the page moves nothing: the chip moves once); whether it stands in the place of the page's
// conversation or its terminal, where there is room for one (the page's switch names it there: session/ViewSwitch.tsx); the way from the map's mark to the view; and Lysica's, whole in one piece, for a page that gives it no room.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, sessionName, ui, useLocal, useUi } from '../data/index.ts';
import { Icon, Modal, useFleet } from '../kit/index.ts';
import { BrowserView } from './BrowserView.tsx';
import { browsingOf, chipOf, wentWords } from './words.ts';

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

/**
 * Whether a session's page shows its browser. It opens by itself only where the owner left it open last and something is in it, or the map's mark led here.
 * One that closes by itself while it stands in the place of the rest leaves that place, and a toast says why: what was under it is there again. Is it back before the
 * owner did anything on the page, and soon, it has that place again. `goOn`: gives the keys a place where what had them went with the browser.
 */
export function usePane(s: SessionInfo | undefined, sessions: readonly SessionInfo[], goOn?: () => void): Pane {
  const [last, setLast] = useLocal('browser.open', false);
  const [wide, setWide] = useLocal('browser.wide', false);
  const [one, setOne] = useState(() => matchMedia('(max-width: 900px)').matches); // until the switch has looked
  const first = (x: SessionInfo | undefined): boolean => !!x && (takeAsked(x.id) || (last && browsingOf(x, sessions) !== null));
  const [at, setAt] = useState(() => ({ id: s?.id, open: first(s) }));
  let now = at;
  if (s?.id !== at.id) { now = { id: s?.id, open: first(s) }; setAt(now); }
  const browsing = s ? browsingOf(s, sessions) : null, live = browsing !== null, open = now.open && !!s?.browser, over = open && one;
  /** It left its place by itself just now, and whether the owner held it. */
  const [left, setLeft] = useState<{ held: boolean } | null>(null);
  const was = useRef({ id: s?.id, live, held: false });
  const say = (what: 'closed' | 'ended' | 'back', held: boolean) => {
    const key = `browser ${s!.id}`, words = wentWords(what, sessionName(s!), held);
    if (words) ui.went(words.title, words.body, key); else ui.unsay(key);
  };
  useLayoutEffect(() => {
    const before = was.current;
    if (before.id !== s?.id) setLeft(null);
    // For this page alone: what the next one starts from is the owner's word.
    else if (before.live && !live && over) { setAt({ id: s?.id, open: false }); setLeft({ held: before.held }); say(s!.state === 'exited' ? 'ended' : 'closed', before.held); }
    else if (!before.live && live && left && one) { setAt({ id: s?.id, open: true }); setLeft(null); say('back', left.held); }
  }, [s?.id, live]);
  useLayoutEffect(() => { was.current = { id: s?.id, live, held: browsing?.held ?? false }; });
  // A session that is stopped loses its browser a moment before it ends.
  useEffect(() => { if (left && s?.state === 'exited') { setLeft(null); say('ended', left.held); } }, [left, s?.state]);
  // Whatever the owner presses or goes to since is what they chose: nothing comes over that.
  useEffect(() => {
    if (!left) return;
    const done = () => setLeft(null), t = setTimeout(done, BACK_MS), acts = ['pointerdown', 'click', 'focusin'] as const;
    for (const act of acts) document.addEventListener(act, done, true);
    return () => { clearTimeout(t); for (const act of acts) document.removeEventListener(act, done, true); };
  }, [left]);
  // Read as it is drawn: what has the keys is gone from the page before any effect runs.
  const keys = !live && !!document.activeElement?.closest('.bv, .view-browser');
  useLayoutEffect(() => { if (keys && (document.activeElement ?? document.body) === document.body) goOn?.(); });
  const put = (o: boolean) => { setAt({ id: s?.id, open: o }); setLeft(null); };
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
  // It goes with her page, and with her: a dialog nobody draws would keep the page under it out of reach.
  useEffect(() => { if (open && !here) ui.close(); }, [open, here]);
  useEffect(() => () => { if (ui.get().dialog?.kind === 'her-browser') ui.close(); }, []);
  return s && open ? <Modal title={named('What Lysica is looking at')} icon="globe" onClose={() => ui.close()} wide testId="her-browser-view"><BrowserView key={s.id} session={s} /></Modal> : null;
}
