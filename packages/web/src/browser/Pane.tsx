// Where a session's browser shows (W-2): the chip on its page, which is live while the browser is open and opens the
// view; whether the view is open, which this device remembers and nothing else decides (a browser that opens while the
// owner is on the page moves nothing: the chip moves once); the switch between the browser and what the page shows (its
// conversation or its terminal) where there is room for one; the way from the map's mark to the view; and Lysica's, whole in one piece, for a page that gives it no room.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, ui, useLocal, useUi } from '../data/index.ts';
import { Icon, Modal, useFleet } from '../kit/index.ts';
import { BrowserView } from './BrowserView.tsx';
import { browsingOf, chipOf } from './words.ts';

/** The session whose browser the owner asked to see, from the map, until its page has opened it. */
let asked: string | null = null;
/** The next time that session's page opens, its browser is open on it. */
export const watchBrowser = (sessionId: string): void => { asked = sessionId; };
const takeAsked = (id: string): boolean => { const mine = asked === id; if (mine) asked = null; return mine; };

export interface Pane {
  open: boolean;
  /** The owner opens or closes it: that is what the next session's page starts from. */
  show(open: boolean): void;
  /** Beside what the page shows the picture has the larger share. */
  wide: boolean;
  setWide(wide: boolean): void;
  /** It stands in the place of the conversation or the terminal, where a page has no room for both: the stylesheet decides, and the switch looks (PaneSwitch). */
  over: boolean;
  setOne(one: boolean): void;
}

/** Whether a session's page shows its browser. It opens by itself only where the owner left it open last and something is in it, or the map's mark led here. */
export function usePane(s: SessionInfo | undefined, sessions: readonly SessionInfo[]): Pane {
  const [last, setLast] = useLocal('browser.open', false);
  const [wide, setWide] = useLocal('browser.wide', false);
  const [one, setOne] = useState(() => matchMedia('(max-width: 900px)').matches); // until the switch has looked
  const first = (x: SessionInfo | undefined): boolean => !!x && (takeAsked(x.id) || (last && browsingOf(x, sessions) !== null));
  const [at, setAt] = useState(() => ({ id: s?.id, open: first(s) }));
  let now = at;
  if (s?.id !== at.id) { now = { id: s?.id, open: first(s) }; setAt(now); }
  const open = now.open && !!s?.browser;
  return { open, over: open && one, setOne, show: (o) => { setAt({ id: s?.id, open: o }); setLast(o); }, wide, setWide };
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

/** Where a page has room for one, its browser or what it shows else (`under`): the two as one choice. The stylesheet shows it only there. */
export function PaneSwitch({ session: s, pane, under }: { session: SessionInfo; pane: Pane; under: 'Chat' | 'Terminal' }) {
  const { sessions } = useFleet();
  const b = browsingOf(s, sessions);
  const box = useRef<HTMLDivElement>(null), shown = !!s.browser && (pane.open || !!b), { setOne } = pane;
  useLayoutEffect(() => {
    const e = box.current;
    if (!e) return;
    const look = () => setOne(e.clientHeight > 0), watch = new ResizeObserver(look);
    look();
    watch.observe(e);
    return () => watch.disconnect();
  }, [shown]);
  if (!shown) return null;
  return (
    <div ref={box} className="pills bv-switch" role="radiogroup" aria-label={`${under} or browser`} data-testid="pane-switch">
      <button type="button" role="radio" aria-checked={!pane.open} className={`pill${pane.open ? '' : ' on'}`} onClick={() => pane.show(false)} data-testid="pane-terminal">{under === 'Terminal' && <Icon name="terminal" size={14} />} {under}</button>
      <button type="button" role="radio" aria-checked={pane.open} className={`pill${pane.open ? ' on' : ''}`} onClick={() => pane.show(true)} data-testid="pane-browser"><Mark live={b !== null} held={b?.held ?? false} /> Browser</button>
    </div>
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
