// Where a session's browser shows (W-2): the chip on its page, which is live while the browser is open and opens the
// view; whether the view is open, which this device remembers and nothing else decides (a browser that opens while the
// owner is on the page moves nothing: the chip moves once); the switch between terminal and browser where there is room
// for one; the way from the map's mark to the view; and Lysica's, whole in one piece, for a page that gives it no room.
import { useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, useLocal } from '../data/index.ts';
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
  /** Beside the terminal the picture has the larger share. */
  wide: boolean;
  setWide(wide: boolean): void;
}

/** Whether a session's page shows its browser. It opens by itself only where the owner left it open last and something is in it, or the map's mark led here. */
export function usePane(s: SessionInfo | undefined, sessions: readonly SessionInfo[]): Pane {
  const [last, setLast] = useLocal('browser.open', false);
  const [wide, setWide] = useLocal('browser.wide', false);
  const first = (x: SessionInfo | undefined): boolean => !!x && (takeAsked(x.id) || (last && browsingOf(x, sessions) !== null));
  const [at, setAt] = useState(() => ({ id: s?.id, open: first(s) }));
  let now = at;
  if (s?.id !== at.id) { now = { id: s?.id, open: first(s) }; setAt(now); }
  return { open: now.open && !!s?.browser, show: (open) => { setAt({ id: s?.id, open }); setLast(open); }, wide, setWide };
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

/** Where a page has room for the terminal or the browser, not both: the two as one choice. The stylesheet shows it only there. */
export function PaneSwitch({ session: s, pane }: { session: SessionInfo; pane: Pane }) {
  const { sessions } = useFleet();
  const b = browsingOf(s, sessions);
  if (!s.browser || (!pane.open && !b)) return null;
  return (
    <div className="pills bv-switch" role="radiogroup" aria-label="Terminal or browser" data-testid="pane-switch">
      <button type="button" role="radio" aria-checked={!pane.open} className={`pill${pane.open ? '' : ' on'}`} onClick={() => pane.show(false)} data-testid="pane-terminal"><Icon name="terminal" size={14} /> Terminal</button>
      <button type="button" role="radio" aria-checked={pane.open} className={`pill${pane.open ? ' on' : ''}`} onClick={() => pane.show(true)} data-testid="pane-browser"><Mark live={b !== null} held={b?.held ?? false} /> Browser</button>
    </div>
  );
}

/**
 * What Lysica is looking at, for her own page: one button, off until it is pressed, that opens her browser over the page
 * with all the view can do. It asks no room of the page that holds it.
 */
export function HerBrowser({ session: s }: { session: SessionInfo | null | undefined }) {
  const { sessions } = useFleet();
  const [open, setOpen] = useState(false);
  const c = s ? chipOf(s, sessions, 'her computer') : null;
  // Her button comes with her first page; a view the owner opened stays until they close it, and says itself what became of the browser.
  if (!s || (!c && !open)) return null;
  return (
    <>
      {c && <button className={`pill bv-her${c.live ? ' live' : ''}`} onClick={() => setOpen(true)} title={named('Watch what Lysica is looking at')} data-site={browsingOf(s, sessions)?.site ?? ''} data-testid="her-browser">
        <Mark live={c.live} held={c.held} /> {c.text}
      </button>}
      {open && <Modal title={named('What Lysica is looking at')} icon="globe" onClose={() => setOpen(false)} wide testId="her-browser-view"><BrowserView key={s.id} session={s} /></Modal>}
    </>
  );
}
