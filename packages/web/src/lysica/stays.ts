// What stands there for as long as the focus is in it goes neither at once as that leaves, nor while a finger is down: it makes room as it goes, and
// the press that left it has still to land on a button that would move.
import { useEffect, useRef, useState } from 'react';

const LEFT_MS = 300;

/** `within`: whether the focus is in it. `left` is told as that leaves it, and whether it stays is `kept`. */
export function useStays(within: () => boolean): { kept: boolean; keep: (is: boolean) => void; left: () => void } {
  const [kept, keep] = useState(false), pressed = useRef(false);
  const left = () => { setTimeout(() => { if (!pressed.current && !within()) keep(false); }, LEFT_MS); };
  useEffect(() => {
    const down = () => { pressed.current = true; }, up = () => { pressed.current = false; left(); };
    const on = [['pointerdown', down], ['pointerup', up], ['pointercancel', up]] as const;
    for (const [what, fn] of on) window.addEventListener(what, fn, true);
    return () => { for (const [what, fn] of on) window.removeEventListener(what, fn, true); };
  }, []);
  return { kept, keep, left };
}
