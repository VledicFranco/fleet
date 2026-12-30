// Where a session's terminal stands in its frame: at the end of what is written, until the owner scrolls away from there.
import type { Terminal } from '@xterm/xterm';

/** The last line of the screen that holds anything, from 0; -1 when nothing does. */
export function lastLine(term: Terminal): number {
  const buf = term.buffer.active;
  let at = term.rows - 1;
  while (at >= 0 && !buf.getLine(buf.baseY + at)?.translateToString(true).trim()) at--;
  return at;
}

/**
 * Keeps the frame at the end of what is written: a screen is often higher than its frame, and Claude Code leaves blank rows
 * under its prompt. Who scrolled away from there stays where they are.
 */
export function followEnd(term: Terminal, frame: HTMLElement): { follow: () => void; stop: () => void } {
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
  let end = 0, height = -1, at = -1, follows = true, typed = 0;
  const look = () => {
    const top = frame.scrollTop;
    // Only in a frame of the size it was left at: as that changes, the browser moves what is in it, not the owner. And only
    // once they moved: a screen that is drawn anew is short for a moment, and its top is then no place they went to for its end.
    if (frame.clientHeight !== height || top === at) return;
    if (typed && follows) { frame.scrollTop = at; return; }
    at = top;
    follows = top >= Math.min(end, frame.scrollHeight - height) - 8;
  };
  const follow = () => {
    look();
    height = frame.clientHeight;
    end = Math.max(0, ((lastLine(term) + 1) * (screen?.offsetHeight ?? 0)) / term.rows - height);
    if (frame.scrollHeight - height <= 8) follows = true; // all of it is in sight: there is nowhere else to be
    if (follows) frame.scrollTop = end;
    at = frame.scrollTop;
  };
  // Text that goes into the field that takes the keys (a space, a capital, an accent) has the browser bring that field into sight, and it stands at
  // the terminal's cursor: at the top of a screen drawn in pieces. The owner went nowhere. The browser tells of that scroll before the next frame.
  const typing = () => { look(); cancelAnimationFrame(typed); typed = requestAnimationFrame(() => { typed = 0; }); };
  const sized = new ResizeObserver(follow);
  for (const el of [frame, screen]) if (el) sized.observe(el);
  frame.addEventListener('scroll', look, { passive: true });
  frame.addEventListener('beforeinput', typing);
  return { follow, stop: () => { sized.disconnect(); cancelAnimationFrame(typed); frame.removeEventListener('scroll', look); frame.removeEventListener('beforeinput', typing); } };
}
