// A page over the canvas (UX.md rule 1): at the side when there is room to keep watching what is behind it, over nearly
// everything for what needs the width, the whole screen on a phone. It takes the focus as it opens and gives it back as
// it closes; Esc, its ×, a tap beside it and the browser's Back close it, all to the same place (kit, closePanel).
import { useEffect, useRef, type ReactNode } from 'react';
import { ui } from '../data/index.ts';
import { closePanel, Icon, useArriving, useHeldFocus, type IconName } from '../kit/index.ts';

export function Panel({ title, icon, size, modal, notes, children }: { title: string; icon: IconName; size: 'side' | 'wide'; modal: boolean; notes: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useHeldFocus(box);
  const arriving = useArriving(title);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || ui.get().dialog || (t && (t.matches('input, textarea, select') || t.isContentEditable))) return;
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
          <h1><Icon name={icon} size={17} />{title}</h1>
          {notes && <div className="panel-notes">{notes}</div>}
          <button className="icon-btn close" onClick={closePanel} aria-label="Back to the canvas" title="Close (Esc)" data-testid="back-to-fleet"><Icon name="x" size={16} /></button>
        </header>
        <div className="panel-body">{children}</div>
      </section>
    </>
  );
}
