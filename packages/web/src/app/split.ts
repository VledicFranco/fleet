// How the page is shared between the canvas and the conversation with Lysica, which is always there (UX.md rule 10): beside the
// canvas where the window is wide enough for both, under it on a phone. The owner drags the line between them; each size is
// kept in this browser. Pure: what a size may be in a window, and what a key or a drag makes of it.

/** `side`: the conversation at the right of the canvas. `foot`: under it. */
export type Split = 'side' | 'foot';

/** The page's bar over the canvas, and the space from the window's edge to what floats (kit/tokens.css, `--edge-gap`). */
const BAR = 64;
export const EDGE = 16;
/** What the conversation needs at least: her line with its buttons. At the foot that is all of it then: her line under the canvas, and nothing over it
 *  but what she waits for or why she is not there, for which it is as high as that needs (app/Chat.tsx measures it). */
export const LEAST: Record<Split, number> = { side: 320, foot: 88 };
/** Under the canvas, the least height that holds her name, the tabs and a few lines of the conversation over her line. Lower than that it is her line alone (`short`). */
export const SHORT = 280;
/** Whether the conversation is only her line: under the canvas, dragged down as far as it goes, or in a window too low for more. */
export const short = (split: Split, size: number): boolean => split === 'foot' && size < SHORT;
/** What is left of the canvas at least: a zone's width, and a strip a card can be read in. */
const CANVAS: Record<Split, number> = { side: 400, foot: 170 };
/** A window too narrow or too low for the two side by side (a phone, upright or on its side, two apps on one screen): they stand one over the other. */
export const FOOT_MEDIA = '(max-width: 700px), (max-height: 480px)';

/** The first size, before the owner chose one: a column of words or two fifths of a narrow window. Under the canvas her line alone: a phone's screen is the map's until the owner drags the conversation up. */
export const first = (split: Split, win: number): number => (split === 'side' ? Math.round(Math.max(360, Math.min(440, win * .4))) : LEAST.foot);

/** What a tap on the line between the two makes of her line alone: the conversation over it, as high as the owner last had it open (`was`), or two fifths of the window, where that has room. */
export const opened = (win: number, was: number | null = null): number =>
  within('foot', typeof was === 'number' && Number.isFinite(was) && !short('foot', was) ? was : Math.max(SHORT, win * .42), win);

/** The most it may take of a window this wide (`side`) or high (`foot`): never less than `LEAST`, also where the canvas pays for it. */
export function most(split: Split, win: number): number {
  const to = Math.max(LEAST[split], win - CANVAS[split] - (split === 'side' ? 2 * EDGE : BAR));
  return short(split, to) ? LEAST.foot : to; // under the canvas nothing is between her line and the conversation
}

/** The size asked for, as this window can give it. `null`, or what is no size (the browser's store holds what anything wrote there): none was chosen yet. Under the canvas nothing is between her line alone and the least that holds the conversation: lower than that, or in a window that cannot give it, it is her line. */
export function within(split: Split, asked: number | null, win: number): number {
  const to = Math.round(Math.min(most(split, win), Math.max(LEAST[split], typeof asked === 'number' && Number.isFinite(asked) ? asked : first(split, win))));
  return short(split, to) ? LEAST.foot : to;
}

/** Under the canvas what needs the owner stands folded over the conversation, and its answers are whole first. `cap`: what that leaves the conversation (null:
 *  nothing asks for room). A size over it is drawn as high as the cap, or as her line alone where the cap holds no conversation. The owner's size is not changed by
 *  it: the conversation is that high again once nothing waits. */
export const capped = (size: number, cap: number | null): number => (cap === null || size <= cap ? size : short('foot', cap) ? LEAST.foot : Math.floor(cap));
/** The cap once the folded sheet lacks `lacks` px for its answers over a conversation `now` px high: it only gets lower while the same question stands
 *  there, so that the conversation does not go up and down under one question (as another takes its place, mission/sheet.ts tells what that one lacks
 *  over the owner's own height, and the cap is counted from none: app/Chat.tsx). */
export const lowered = (cap: number | null, now: number, lacks: number): number | null => (lacks > 0 ? Math.min(cap ?? Infinity, now - lacks) : cap);

/** All it takes at its own address under the canvas, where the owner came for it: the window under the bar, for there it is the page (the canvas is a tap or
 *  a drag of the line away). Beside the canvas its address changes nothing: it keeps the owner's width. */
export const whole = (win: number): number => Math.max(LEAST.foot, win - BAR);

/** Where the pointer is, as the size the line between the two would give: from the right edge, or from the foot. */
export const dragged = (split: Split, at: { x: number; y: number }, win: { width: number; height: number }): number =>
  (split === 'side' ? win.width - at.x - EDGE : win.height - at.y);

/** What one press of an arrow key moves the line by; a drag shorter than that is no drag. */
export const STEP = 24;
/** What a key on the line makes of the size, or null for a key that is not the line's. The arrow that points at the canvas makes the conversation larger. */
export function keyed(split: Split, key: string, now: number, win: number): number | null {
  const more = split === 'side' ? 'ArrowLeft' : 'ArrowUp', less = split === 'side' ? 'ArrowRight' : 'ArrowDown';
  const up = short(split, now) ? Math.max(SHORT, now + STEP) : now + STEP;
  const to = key === more ? up : key === less ? now - STEP : key === 'Home' ? LEAST[split] : key === 'End' ? most(split, win) : null;
  return to === null ? null : within(split, to, win);
}

/** What the canvas keeps clear for the conversation, in pixels (mission/Mission.tsx): at its right with the gap between the two, or at its foot. */
export const room = (split: Split, size: number): { right: number; bottom: number } =>
  (split === 'side' ? { right: size + 2 * EDGE, bottom: 0 } : { right: 0, bottom: size });

/** Whether the canvas is no wider than a phone's screen: a phone, or a window that the conversation beside it leaves that little of. What stands at its
 *  foot is set as on a phone then (the week's line, the canvas's mark). `width`: the window's. */
export const narrow = (split: Split, size: number, width: number): boolean => width - room(split, size).right <= 700;
