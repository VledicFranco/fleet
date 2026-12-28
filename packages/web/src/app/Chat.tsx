// The conversation with Lysica beside the canvas (UX.md rule 10): always there, at the right where the window has room
// for both and under the canvas on a phone, with the line between the two for the owner to drag, by pointer or by keys.
// What it is inside is hers (lysica/); how much of the page it takes is kept in this browser, one size for each way.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { named, useLocal } from '../data/index.ts';
import { herLine, navigate, STILL_MS, takesLetters, useMedia } from '../kit/index.ts';
import type { WordsRoom } from '../mission/index.ts';
import { capped, dragged, EDGE, FOOT_MEDIA, keyed, LEAST, lowered, most, narrow, opened, room, short, SHORT, STEP, whole, within, type Split } from './split.ts';

function useWindow(): { width: number; height: number } {
  const [win, setWin] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const read = () => setWin((was) => (was.width === window.innerWidth && was.height === window.innerHeight ? was : { width: window.innerWidth, height: window.innerHeight }));
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return win;
}

export interface ChatSplit {
  split: Split;
  /** What the canvas keeps clear, once the owner let go of the line: it does not move with every pixel of a drag. */
  room: { right: number; bottom: number };
  /** The page's own measures, for the stylesheets (app/shell.css). */
  style: CSSProperties;
  /** The canvas is no wider than a phone's screen (app/split.ts): what stands at its foot is set as on a phone. */
  narrow: boolean;
  /** Under the canvas at its own address it is the page: all under the bar is its, and the canvas is a tap or a drag of the line away. */
  full: boolean;
  /** What the folded sheet of what needs the owner lacks for its answers, in pixels (mission/sheet.ts), and null once nothing waits: under the canvas the
   *  conversation gives way by that much until then, and keeps the owner's size for after. `anew`: another question took the place of the one before, and it
   *  is what that one lacks over the conversation at the owner's own size (`own`): what the one before held back is given back in the same drawing. */
  lacks: (px: number | null, anew?: boolean) => void;
  /** What the conversation would take of the canvas's foot at the owner's own size, with nothing held back for a question; null: it is not under the sheet. */
  own: number | null;
  /** For the folded sheet to fill, while a question stands in it (mission/sheet.ts): what its answers would lack over a conversation that takes so much of the
   *  foot. Under her line alone they lack nothing and it told of none: a tap or a key that opens the conversation asks first. */
  would: MutableRefObject<((foot: number) => number) | null>;
  /** What her words over her line may have under that sheet (mission/sheet.ts). */
  words: MutableRefObject<WordsRoom>;
  /** What a press on these does before the conversation opens (lysica/LysicaView.tsx); null: none stand there. Where they have no line, the line between the two is pressed for them. */
  leads: MutableRefObject<(() => void) | null>;
  /** For `<ChatPane>`. `alone`: it is her line alone (app/split.ts, `short`). `onOpen`: to that height, or as a tap opens it. */
  pane: Pick<ChatSplit, 'words' | 'leads'> & { split: Split; size: number; least: number; most: number; moving: boolean; alone: boolean; full: boolean; onMove: (to: number | null) => void; onSet: (to: number) => void; onFirst: () => void; onHigh: (high: number | null) => void; onOpen: (to?: number) => void };
}

/** Whether the owner writes in a field of the conversation other than her line: her studio, a wish for a worker. */
const writesBeside = (): boolean => { const on = document.activeElement as HTMLElement | null; return takesLetters(on) && on !== herLine() && !!on?.closest('.chat-pane'); };

/** `tall`: the conversation is what the owner came for (its own address): on a phone it is the page then, all under the bar. */
export function useChatSplit(tall: boolean): ChatSplit {
  const split: Split = useMedia(FOOT_MEDIA) ? 'foot' : 'side';
  const win = useWindow();
  const [width, setWidth] = useLocal<number | null>('chat.width', null);
  const [height, setHeight] = useLocal<number | null>('chat.height', null);
  /** How high the conversation last stood open under the canvas: folded to her line and opened again, it is that high. */
  const [lastOpen, setLastOpen] = useLocal<number | null>('chat.open', null);
  /** Where the line is while it is dragged; `last`: where the pointer was last, also when it is let go of before the page drew that. */
  const [moving, setMoving] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  /** How high her line alone stands with what is over it (why she is not there, what she waits for): as the page drew it. */
  const [high, setHigh] = useState<number | null>(null);
  const span = split === 'side' ? win.width : win.height;
  const full = split === 'foot' && tall;
  /** What a question that waits folded over the conversation leaves it (app/split.ts, `capped`): for as long as something waits, in a window that changes too
   *  (a smaller one is measured again and leaves less; a larger one keeps what was safe). */
  const [cap, setCap] = useState<number | null>(null);
  /** The question came, or lacked more, while the owner wrote in a field of the conversation other than her line: her line alone would take that field from
   *  under their words, and the next of them would be the page's shortcuts. For as long as that question stands there (the next one decides for itself) it
   *  gives way no further than the least that holds a conversation. */
  const [spared, setSpared] = useState(false);
  const leaves = (to: number | null) => (spared && to !== null ? Math.max(to, SHORT) : to);
  const given = (of: number) => (split === 'foot' && !full ? capped(of, leaves(cap)) : of);
  /** The owner's size that such a question holds back, once they chose less under it: back at what the question leaves, it is theirs again for after. */
  const heldBack = useRef<number | null>(null);
  if (cap === null || split !== 'foot') heldBack.current = null;
  /** What it is on the canvas: the owner's size, or the first one. */
  const own = within(split, split === 'side' ? width : height, span);
  const kept = full ? whole(span) : given(own);
  const size = moving === null ? kept : given(within(split, moving, span));
  /** The size is the owner's from now on, where it is another than it was (a drag or a key that ends where it began chose nothing, nor does one that asks
   *  for more than a waiting question leaves: what was kept is for after it, also where the owner made it smaller under that question and as high as it lets again). */
  const set = (to: number) => {
    if (heldBack.current !== null && given(to) === given(heldBack.current)) to = heldBack.current;
    if (to === own || (!full && given(to) === kept)) return;
    if (given(own) < own && to < own) heldBack.current ??= own;
    (split === 'side' ? setWidth : setHeight)(to);
    if (split === 'foot' && !short(split, to)) setLastOpen(to);
  };
  /** At its own address it is never her line alone, however low the window, but under a drag that takes it there. */
  const alone = (of: number) => short(split, of) && (!full || moving !== null);
  const drawn = (of: number) => (alone(of) ? high ?? LEAST.foot : of);
  const would = useRef<((foot: number) => number) | null>(null), words = useRef<WordsRoom>({ lacks: null, fit: null }), leads = useRef<(() => void) | null>(null);
  /** Her line alone opens, as the line between the two is tapped or a key makes it higher: the conversation over it, and as the page, at its own address, where
   *  the window is too low for both or a question that waits leaves no conversation. That one has not said so under her line alone, where it lacks nothing:
   *  it is asked what it would lack over the conversation as it would open, before anything is drawn, and that is what it leaves from then on. */
  const open = (to = opened(win.height, lastOpen)) => {
    if (!alone(kept)) return;
    const at = room(split, to).bottom, px = cap === null && !short(split, to) ? would.current?.(at) ?? 0 : 0, left = lowered(cap, at, px);
    if (px > 0) setCap(left);
    if (short(split, capped(to, leaves(left)))) navigate('/lysica'); else set(to);
  };
  /** How high the page draws it now under the canvas, which is what the sheet over it was measured against; null: it is not under the sheet (beside the
   *  canvas, or the page itself). */
  const stands = useRef<number | null>(null);
  stands.current = split === 'foot' && !full ? room(split, drawn(size)).bottom : null;
  /** The same at the owner's own size, with nothing held back: what another question is measured against. */
  const free = split === 'foot' && !full ? room(split, drawn(moving === null ? own : within(split, moving, span))).bottom : null, unheld = useRef(free);
  unheld.current = free;
  const lacks = useCallback((px: number | null, anew = false) => {
    const writes = px !== null && px > 0 && writesBeside();
    setSpared((was) => px !== null && ((was && !anew) || writes));
    setCap((was) => {
      const now = anew ? unheld.current : stands.current;
      return px === null || (anew && now === null) ? null : now === null ? was : lowered(anew ? null : was, now, px);
    });
  }, []);
  return {
    split, full, lacks, would, words, leads, own: free, room: room(split, drawn(kept)), narrow: narrow(split, kept, win.width),
    style: { '--chat-size': `${size}px`, '--chat-right': `${split === 'side' ? size + EDGE : 0}px`, '--chat-foot': `${room(split, drawn(size)).bottom}px` } as CSSProperties,
    pane: {
      words, leads, split, size, least: LEAST[split], most: given(most(split, span)), moving: moving !== null, alone: alone(size), full,
      onMove: (to) => { if (to === null && last.current !== null) set(within(split, last.current, span)); last.current = to; setMoving(to); },
      onSet: set, onFirst: () => (split === 'side' ? setWidth : setHeight)(null), onHigh: setHigh, onOpen: open,
    },
  };
}

/** What her words over her line have, the most first (lysica/pane.css): all their lines, one of them, or none, where the line between the two says that they are there and leads to them. */
const WORDS = ['', 'one', 'none'];
/** How high her line alone (`pane`) stands, with her words given the most that leaves a card folded over it all of its answers (`lacks`: what these would lack over so much, mission/sheet.ts), and
 *  more than one line of them only where what it asks is whole over those too. It goes by what each would take, not by what is drawn now, so no two of them take turns. An
 *  answered card stays its moment: nothing changes under it. */
export function fitted(pane: HTMLElement, lacks: WordsRoom['lacks']): number {
  const high = () => Math.ceil(pane.getBoundingClientRect().height);
  if (lacks?.(high()) === null) return high();
  for (const to of WORDS) {
    if (to) pane.setAttribute('data-words', to); else pane.removeAttribute('data-words');
    if (!lacks?.(high(), !to)) break;
  }
  return high();
}

/** `covered`: a page, or the open tray, lies over all of it. It is not drawn then, and takes no key: nothing under them is seen, pressed, read out or heard (lysica/LysicaView.tsx). `onLeave`: back to the canvas, from its own address. */
export function ChatPane({ words, leads, split, size, least, most: top, moving, alone, full, onMove, onSet, onFirst, onHigh, onOpen: open, covered, onLeave, children }: ChatSplit['pane'] & { covered: boolean; onLeave: () => void; children: ReactNode }) {
  /** Where the pointer went down on the line, until it is let go of; null: it is not held. */
  const held = useRef<{ x: number; y: number; moved: boolean; up: number } | null>(null);
  /** Ends the wait for the click a press on the line still has coming: one wait at a time, over with the next press anywhere, and with the line itself. */
  const coming = useRef<(() => void) | null>(null);
  useEffect(() => () => coming.current?.(), []);
  const pane = useRef<HTMLElement>(null);
  /** When what stands over her line alone last moved the line between the two: as it came, grew or went. */
  const lifted = useRef(-Infinity);
  const win = () => ({ width: window.innerWidth, height: window.innerHeight });
  // Her line alone is as high as what stands in it: the canvas keeps clear of what the page drew.
  useLayoutEffect(() => {
    const e = pane.current;
    if (!alone || !e) { onHigh(null); return undefined; }
    let was = 0;
    const read = () => { const now = fitted(e, words.current.lacks); if (was && now !== was) lifted.current = Date.now(); was = now; onHigh(now); return now; };
    read();
    words.current.fit = (drawing) => (drawing ? read() : flushSync(read));
    // What comes into it or goes (her words, why she is not there), and what a rule folds in it with nothing coming or going (her words under a card
    // that waits, lysica/pane.css), is known before anything else looks at the page: the sheet that stands on it has moved by then, and a tap that
    // was on its way finds a button that knows it moved (kit/moved.ts).
    const seen = new ResizeObserver(() => flushSync(read));
    seen.observe(e);
    const grew = new MutationObserver(() => flushSync(read));
    grew.observe(e, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', read);
    return () => { words.current.fit = null; e.removeAttribute('data-words'); seen.disconnect(); grew.disconnect(); window.removeEventListener('resize', read); };
  }, [alone]);
  /** Her line alone opens; where the line between the two says that she said something, at that. */
  const onOpen = (to?: number) => { if (pane.current?.getAttribute('data-words') === 'none') leads.current?.(); open(to); };
  /** A drag ends as the line is let go of. A tap that moved nothing ends in its click (`tap`), and not here: what this draws anew lies under the finger by then,
   *  and the click of the same tap would press it (seen: the switch that lets her drive every worker, a tab of hers). */
  const letGo = (e: { type?: string }) => {
    const was = held.current;
    held.current = null;
    if (!was) return;
    onMove(null);
    // The click this press still brings is the line's alone, until the next press. After a drag (a mouse's, and a finger's where a browser takes more than 16 px
    // for a tap) it is for nothing that came under the pointer. After a tap it is the line's wherever the finger lifted: a browser sends it to what lies there,
    // which beside the line is her answer, her voice or what the owner writes. A press the browser took away brings none.
    if (e.type !== 'pointercancel') {
      const eat = (click: MouseEvent) => {
        over();
        if (click.detail === 0) return; // a key's click is its own
        if (!was.moved && (click.target as Element | null)?.closest?.('.chat-grip')) return; // on the line: its own click taps (`tap`)
        click.stopPropagation();
        click.preventDefault();
        if (!was.moved) tapped.current();
      };
      const over = () => { window.removeEventListener('click', eat, true); window.removeEventListener('pointerdown', over, true); coming.current = null; };
      window.addEventListener('click', eat, true);
      window.addEventListener('pointerdown', over, true);
      coming.current = over;
    }
    if (!was.moved) return;
    // Where it is the page, the line leads back to the canvas, at the height it was let go at.
    if (full) onLeave();
    // In a window too low for both, or under a question that leaves it no more, no drag makes it higher: dragged up, it opens as a tap does (the page, at its own address).
    else if (split === 'foot' && alone && top <= least && was.up > STEP) onOpen();
  };
  /** Where it is the page, back to the canvas as it was there before; under the canvas it opens the conversation over her line, or folds it to that line again. Not for half a
   *  second after what stands over her line moved it, as for all that asks (kit/moved.ts): her words lift it to where an answer of the folded tray stood, and a tap on its way was meant for that. */
  const tap = () => { if (alone && Date.now() - lifted.current < STILL_MS) return; if (full) onLeave(); else if (split === 'foot') { if (alone) onOpen(); else onSet(least); } };
  const tapped = useRef(tap); // as the page is by the time the click comes
  tapped.current = tap;
  return (
    <aside ref={pane} className={`chat-pane${moving ? ' moving' : ''}`} data-split={split} data-covered={covered || undefined} {...(covered ? { inert: '' } : null)} data-short={alone || undefined} data-full={full || undefined} aria-label={named('The conversation with Lysica')} data-testid="chat-pane">
      <div className="chat-grip" role="separator" tabIndex={0} aria-orientation={split === 'side' ? 'vertical' : 'horizontal'}
        aria-label={split === 'side' ? 'How wide the conversation is' : 'How high the conversation is'} aria-valuenow={size} aria-valuemin={least} aria-valuemax={Math.max(top, size)}
        title={split === 'side' ? 'Drag, or use the arrow keys. A double click sets it back.' : 'Drag, tap, or use the arrow keys.'}
        onPointerDown={(e) => { if (e.button !== 0) return; coming.current?.(); e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); held.current = { x: e.clientX, y: e.clientY, moved: false, up: 0 }; }}
        onPointerMove={(e) => {
          const was = held.current;
          if (!was) return;
          // A finger or a pen is never as still as a mouse: what a browser still takes for a tap, and sends a click for, is no drag. Chromium's emulated phone
          // sends that click up to 15 px from where the finger came down, whichever way it went (measured; a phone's own browser may give up sooner): the way
          // is measured as it is, not summed along the axes, and the number stands just over that.
          if (!was.moved && Math.hypot(e.clientX - was.x, e.clientY - was.y) < (e.pointerType === 'mouse' ? 4 : 16)) return;
          was.moved = true;
          was.up = was.y - e.clientY;
          onMove(dragged(split, { x: e.clientX, y: e.clientY }, win()));
        }}
        onPointerUp={letGo} onPointerCancel={letGo} onClick={tap}
        onDoubleClick={() => { if (split === 'side') onFirst(); }}
        onKeyDown={(e) => {
          const to = keyed(split, e.key, size, split === 'side' ? window.innerWidth : window.innerHeight);
          if (to === null) return;
          e.preventDefault();
          // Her line alone is made higher as a tap opens it: as the page, where the window or a question that waits leaves no conversation over the canvas.
          if (!full && split === 'foot' && alone && (e.key === 'ArrowUp' || e.key === 'End')) { onOpen(to); return; }
          // Where it is the page it cannot grow: a key that makes it smaller leads back to the canvas, at that height.
          if (full && to >= size) return;
          onSet(to);
          if (full) onLeave();
        }}
        data-testid="chat-grip"><i aria-hidden="true" /></div>
      {alone && <p className="chat-mark" role="status" data-testid="chat-mark"><i className="dot" aria-hidden="true" />{named('New from Lysica')}</p>}
      {children}
    </aside>
  );
}
