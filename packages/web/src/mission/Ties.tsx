// The ties between the sessions and the accounts they run on (H-14; UX.md, «Which account it spends»). At rest none is drawn:
// the cards say it in words. A look at a card draws its own, and a move draws the new one and dots the old. What is looked
// at is kept here, so that a pointer crossing the map draws no card again.
import { useEffect, useState, type RefObject } from 'react';
import { ViewportPortal } from '@xyflow/react';
import { boxOf, tieCorners, tiePath, type Placed, type Shape } from './layout.ts';
import { useUntilLooked } from './moves.ts';
import type { Tie } from './scene.ts';

/** How long the pointer stays on a card before that is a look: on its way over the map it draws nothing. */
const REST_MS = 150;

/** The card (or Lysica) the owner looks at: under the pointer, with the keyboard's focus, or tapped last. */
function useLook(wrapper: RefObject<HTMLElement>, seen: boolean): string | null {
  // Apart, for each ends in its own way: a page that opens over a tapped card takes the focus, and the tie is there on return.
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const cardOf = (e: Event) => (e.target as Element).closest<HTMLElement>('.react-flow__node-card, .react-flow__node-lysica')?.dataset.id ?? null;
    let over: string | null = null, rest: ReturnType<typeof setTimeout> | undefined;
    const point = (id: string | null) => {
      if (id === over) return;
      over = id;
      clearTimeout(rest);
      setPointed(null);
      if (id) rest = setTimeout(() => setPointed(id), REST_MS);
    };
    const onOver = (e: PointerEvent) => { if (e.pointerType === 'mouse') point(cardOf(e)); };
    const onLeave = () => point(null);
    const onFocus = (e: FocusEvent) => { if ((e.target as Element).matches(':focus-visible')) setFocused(cardOf(e)); };
    const onBlur = () => setFocused(null);
    // What pressed is asked of the press: not every browser's click says it. A mouse and the keyboard have looked already.
    let by = '';
    const onDown = (e: PointerEvent) => { by = e.pointerType; };
    const onClick = (e: MouseEvent) => { setTapped(by === 'touch' || by === 'pen' ? cardOf(e) : null); by = ''; };
    el.addEventListener('pointerover', onOver);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('focusin', onFocus);
    el.addEventListener('focusout', onBlur);
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('click', onClick);
    return () => {
      clearTimeout(rest);
      el.removeEventListener('pointerover', onOver);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('focusin', onFocus);
      el.removeEventListener('focusout', onBlur);
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('click', onClick);
    };
  }, [wrapper]);
  useUntilLooked(tapped, seen, () => setTapped(null));
  return pointed ?? focused ?? tapped;
}

export function Ties({ ties, placed, shape, wrapper, seen }: { ties: readonly Tie[]; placed: Placed; shape: Shape; wrapper: RefObject<HTMLElement>; seen: boolean }) {
  const look = useLook(wrapper, seen);
  // The old one of a move first: where both share a way, the line of what is so now lies over the dots.
  const drawn = ties.filter((t) => t.how !== 'now' || t.from === look || t.to === look).sort((a, b) => Number(b.how === 'left') - Number(a.how === 'left'));
  const ends = new Set(drawn.flatMap((t) => (t.how === 'left' ? [t.from] : [t.from, t.to])).filter((id) => id !== 'lysica'));
  return (
    <ViewportPortal>
      <svg className="ties" aria-hidden="true">
        {drawn.map((t) => {
          const corners = tieCorners(placed, shape, t);
          return corners && <path key={`${t.how} ${t.from} ${t.to}`} className={`tie tie-${t.how}`} d={tiePath(corners)} pathLength={t.how === 'moved' ? 1 : undefined} data-testid="tie" data-how={t.how} data-from={t.from} data-to={t.to} />;
        })}
        {[...ends].map((id) => {
          const b = boxOf(placed, id);
          return b && <rect key={id} x={b.x - 1} y={b.y - 1} width={b.w + 2} height={b.h + 2} rx={19} data-testid="tie-end" data-of={id} />;
        })}
      </svg>
    </ViewportPortal>
  );
}
