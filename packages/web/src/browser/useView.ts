// Watching one session's browser from a view (W-2): it watches only while it is asked to and the page is looked at, so a
// hidden tab or a closed pane lets the node stop taking pictures; what the hub says of it is state, and each picture is
// handed to `draw` without drawing the view again. While the owner holds the browser from this view it goes on watching
// behind a hidden tab too: they are back from the app that gave them a code with the picture, and their hand, as they left it.
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ViewFrame } from '@fleet/protocol';
import { views, type ViewShown } from '../data/index.ts';

/** Whether the tab is in front. */
function useLooking(): boolean {
  const [looking, setLooking] = useState(() => !document.hidden);
  useEffect(() => {
    const change = () => setLooking(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  return looking;
}

/** Whether what `box` holds takes room on the page: a pane that the stylesheet put away takes none. */
export function useInSight(box: RefObject<HTMLElement>): boolean {
  // Not before it was measured: a pane that is put away must not begin to watch for a moment.
  const [inSight, setInSight] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') { setInSight(true); return; }
    const look = () => setInSight(el.clientWidth > 0 && el.clientHeight > 0);
    const ro = new ResizeObserver(look);
    ro.observe(el);
    look();
    return () => ro.disconnect();
  }, [box]);
  return inSight;
}

export interface Watching {
  /** The hub's word on the browser; null before it came. */
  shown: ViewShown | null;
  error: string | null;
  /** A picture has come since it was last said closed. */
  picture: boolean;
  /** Whether it watches now. */
  on: boolean;
}

/** `keep`: watch on while the tab is hidden (the owner holds the browser from here). */
export function useView(sessionId: string, wanted: boolean, draw: (f: ViewFrame) => void, keep = false): Watching {
  const looking = useLooking(), on = wanted && (looking || keep);
  const [shown, setShown] = useState<ViewShown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picture, setPicture] = useState(false);
  const to = useRef(draw);
  to.current = draw;
  // Another session's browser is another picture: nothing of the one before is said of it.
  const [of, setOf] = useState(sessionId);
  if (of !== sessionId) { setOf(sessionId); setShown(null); setError(null); setPicture(false); }
  useEffect(() => {
    if (!on) return;
    return views.watch(sessionId, {
      onFrame: (f) => { setPicture(true); to.current(f); },
      onState: (s) => { setShown(s); if (!s.open) setPicture(false); },
      onError: setError,
    });
  }, [sessionId, on]);
  return { shown, error, picture, on };
}
