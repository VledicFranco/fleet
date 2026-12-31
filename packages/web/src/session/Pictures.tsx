// The pictures of the owner's next message, in and over a session's prompt box (ADR-044): pasted, dropped or picked, each a small square with a
// button that takes it out, and how far it got. A phone offers its library and its camera for the picker's field by itself. What is kept of
// them, and how they go, is data/pictures.ts's.
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { PICTURE_TYPES, picturesText } from '@fleet/protocol/browser';
import { isStuck, type Tray, type trayOf } from '../data/index.ts';
import { AnswerButton, Icon, keepsKeys } from '../kit/index.ts';

type Owns = ReturnType<typeof trayOf>;
const TYPES = Object.keys(PICTURE_TYPES).join(',');
const holdsFiles = (e: { dataTransfer: DataTransfer | null }): boolean => [...(e.dataTransfer?.types ?? [])].includes('Files');

/**
 * What a paste brings that is a picture. One that has words too is words (a table's cells come with a picture of them), but where
 * they are the names of its files and nothing else, which come with the files.
 */
export function pastedPictures(data: Pick<DataTransfer, 'files' | 'getData'>): File[] {
  const files = [...data.files], lines = data.getData('text/plain').split('\n').map((l) => l.trim()).filter(Boolean);
  return files.some((f) => f.type.startsWith('image/')) && lines.every((l) => files.some((f) => f.name === l)) ? files : [];
}

/** Adds them, and takes a drop anywhere on the box; one beside it is left alone, where the browser would open the picture in the page's place. `onAdded`: some were picked or dropped, and the words come next. */
export function usePictures(tray: Owns, takes: boolean, refused: string | null, onAdded: () => void) {
  const [over, setOver] = useState(false);
  const add = (files: Iterable<File>) => { const all = [...files]; if (all.length) { tray.add(all, refused); onAdded(); } };
  useEffect(() => {
    if (!takes) return;
    const stay = (e: globalThis.DragEvent) => { if (holdsFiles(e)) e.preventDefault(); };
    window.addEventListener('dragover', stay);
    window.addEventListener('drop', stay);
    return () => { window.removeEventListener('dragover', stay); window.removeEventListener('drop', stay); };
  }, [takes]);
  const drop = !takes ? {} : {
    onDragOver: (e: DragEvent) => { if (holdsFiles(e)) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => { if (!holdsFiles(e)) return; e.preventDefault(); setOver(false); add(e.dataTransfer.files); },
  };
  const onPaste = (e: ClipboardEvent) => { const files = takes ? pastedPictures(e.clipboardData) : []; if (files.length) { e.preventDefault(); tray.add(files, refused); } };
  return { add, refuse: () => tray.add([], refused), over: over && takes, drop, onPaste };
}

/** `refuse`: says why none is taken, in the place of the picker; null: they are. */
export function PictureButton({ add, refuse }: { add: (files: Iterable<File>) => void; refuse: (() => void) | null }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={field} type="file" accept={TYPES} multiple hidden data-testid="picture-field" onChange={(e) => { add(e.target.files ?? []); e.target.value = ''; }} />
      <button type="button" className="icon-btn picture-add" title="Add images" aria-label="Add images" data-testid="picture-add" onMouseDown={keepsKeys}
        onClick={() => { if (refuse) refuse(); else field.current?.click(); }}><Icon name="image" /></button>
    </>
  );
}

/** What went wrong with each, by its place; those that a page before this one had not sent yet are one line. */
function troubles({ pictures }: Tray): string[] {
  const lost = pictures.flatMap((p, i) => (p.lost ? [i + 1] : [])), last = lost.at(-1);
  const which = lost.length > 1 ? `Images ${lost.slice(0, -1).join(', ')} and ${last}` : `Image ${last}`;
  return [...(lost.length ? [`${which} had not reached the session's computer as this page was opened anew.`] : []), ...pictures.flatMap((p, i) => (p.why ? [`Image ${i + 1}: ${p.why}.`] : []))];
}
/** What somebody who does not see them hears. */
function heard({ pictures }: Tray): string {
  const here = pictures.filter((p) => p.id).length, going = pictures.filter((p) => !p.id && !isStuck(p)).length;
  return !pictures.length ? '' : going ? `Adding ${picturesText(going)}…` : here ? `${picturesText(here)} to send.` : '';
}

/** What is brought into sight stands this far from the edge of its row: clear of where that fades (pictures.css). */
const CLEAR_PX = 32;
/**
 * Where they are more than their row shows, the newest is brought into sight as it comes, and so is one that was not taken, as that is known, and one that took the place of a lost one. Counts how often: what stands under
 * a finger is another one then. The row alone moves, never the page. One that goes sideways fades where it goes on (`data-more`): whole squares alone would look like all of them.
 */
function useInSight({ pictures }: Tray) {
  const row = useRef<HTMLUListElement>(null), had = useRef<readonly string[]>([]), [moves, setMoves] = useState(0);
  useLayoutEffect(() => {
    const is = pictures.map((p) => `${p.key}${p.back ? ' back' : ''}${isStuck(p) ? ' stuck' : ''}`), fresh = is.filter((x) => !had.current.includes(x)), at = is.indexOf(fresh.find((x) => x.endsWith('stuck')) ?? fresh.at(-1) ?? '');
    had.current = is;
    const box = row.current, one = box?.children[at];
    if (!box || !one || (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight)) return;
    const b = box.getBoundingClientRect(), o = one.getBoundingClientRect(), was = [box.scrollLeft, box.scrollTop];
    const by = (from: number, to: number, first: number, end: number) => Math.max(0, end + CLEAR_PX - to) || Math.min(0, first - CLEAR_PX - from);
    box.scrollLeft += by(b.left, b.right, o.left, o.right);
    box.scrollTop += by(b.top, b.bottom, o.top, o.bottom);
    if (box.scrollLeft !== was[0] || box.scrollTop !== was[1]) setMoves((n) => n + 1);
  }, [pictures]);
  useLayoutEffect(() => {
    const box = row.current;
    if (!box) return;
    const look = () => { const after = box.scrollWidth - box.clientWidth - box.scrollLeft; box.setAttribute('data-more', [box.scrollLeft > 1 && 'before', after > 1 && 'after'].filter(Boolean).join(' ')); };
    look();
    const sizes = new ResizeObserver(look);
    sizes.observe(box);
    box.addEventListener('scroll', look);
    return () => { sizes.disconnect(); box.removeEventListener('scroll', look); };
  }, [pictures.length]);
  return { row, moves };
}

/** `takes`: an image can still go to the session. `onPressed`: a button that may have had the keyboard is gone, or does nothing more. */
export function PictureRow({ tray, now, takes, onPressed }: { tray: Owns; now: Tray; takes: boolean; onPressed: () => void }) {
  const { row, moves } = useInSight(now);
  const wrong = [...troubles(now), ...(now.note ? [now.note.replace(/[^.]$/, '$&.')] : [])];
  return (
    <>
      <span className="sr" role="status" data-testid="pictures-heard">{heard(now)}</span>
      {now.pictures.length > 0 && (
        <ul ref={row} className="pictures" aria-label="Images to send" data-testid="pictures">
          {now.pictures.map((p, i) => (
            <li key={p.key} className="picture" data-state={p.id ? 'here' : isStuck(p) ? 'failed' : 'going'} data-testid="picture">
              {p.thumb ? <img src={p.thumb} alt={`Image ${i + 1}`} /> : <Icon name="image" />}
              {takes && p.again && <AnswerButton answers={`${p.key} ${moves}`} type="button" className="icon-btn picture-again" onMouseDown={keepsKeys} onClick={() => { p.again?.(); onPressed(); }} title="Try again" aria-label={`Try image ${i + 1} again`} data-testid="picture-again"><Icon name="refresh" /></AnswerButton>}
              <AnswerButton answers={`${p.key} ${moves}`} type="button" className="icon-btn picture-remove" onMouseDown={keepsKeys} onClick={() => { tray.remove(p.key); onPressed(); }} title="Remove" aria-label={`Remove image ${i + 1}`} data-testid="picture-remove"><Icon name="close" size={14} /></AnswerButton>
            </li>
          ))}
        </ul>
      )}
      {wrong.length > 0 && <div className="error" role="alert" data-testid="pictures-wrong">{wrong.map((w) => <div key={w}>{w}</div>)}</div>}
    </>
  );
}
