// A page over the canvas (UX.md rule 1): at the side when there is room to keep watching what is behind it, over nearly
// everything for what needs the width, the whole screen on a phone. It takes the focus as it opens and gives it back as
// it closes; Esc, its ×, a tap beside it and the browser's Back close it, all to the same place (kit, closePanel).
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ui } from '../data/index.ts';
import { closePanel, Icon, parseRoute, typing, useArriving, useHeldFocus, type IconName } from '../kit/index.ts';

/** How far down a page was when another took its place: Back shows it there again. One that was closed opens at its top, and so does a form. */
const leftAt = new Map<string, number>();
function useKeptPlace(body: RefObject<HTMLElement>, id: string, form: boolean): void {
  useLayoutEffect(() => {
    const e = body.current!, at = leftAt.get(id) ?? 0;
    // What comes a moment after the page (the audit log) makes the room for it, unless the owner went on by then.
    const grows = new ResizeObserver(() => { e.scrollTop = at; if (e.scrollTop >= at - 1) grows.disconnect(); });
    const stop = () => grows.disconnect();
    if (at) { e.scrollTop = at; for (const c of e.children) grows.observe(c); }
    for (const on of ['wheel', 'pointerdown', 'keydown']) e.addEventListener(on, stop, { once: true, passive: true });
    return () => {
      stop();
      if (parseRoute(location.hash).name === 'fleet') leftAt.clear(); else if (!form) leftAt.set(id, e.scrollTop);
    };
  }, []);
}

/** `id`: the page it is, whatever its title says by now. `titleId`: the test id of a title that names what the owner made. */
export function Panel({ id, title, titleId, icon, size, form = false, modal, notes, children }: { id: string; title: string; titleId?: string; icon: IconName; size: 'side' | 'wide'; form?: boolean; modal: boolean; notes: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  useHeldFocus(box);
  useKeptPlace(body, id, form);
  const arriving = useArriving(id);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open dialog first (UX rule 1): this listener hears the key before the dialog's own does.
      if (e.key !== 'Escape' || e.defaultPrevented || ui.get().dialog || typing(e.target)) return;
      closePanel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      {modal && <div className="panel-shade" onClick={closePanel} aria-hidden="true" />}
      <section ref={box} className={`panel-over panel-${size}${arriving}`} role="dialog" aria-modal={modal} aria-label={title} tabIndex={-1} data-testid="panel">
        <header className="panel-bar">
          <h1><Icon name={icon} size={17} /><span className="name" data-testid={titleId}>{title}</span></h1>
          {notes && <div className="panel-notes">{notes}</div>}
          <button className="icon-btn close" onClick={closePanel} aria-label="Back to the canvas" title="Close (Esc)" data-testid="back-to-fleet"><Icon name="x" size={16} /></button>
        </header>
        <div ref={body} className="panel-body">{children}</div>
      </section>
    </>
  );
}
