// The picture that goes up to her, kept beside her line and not in it: that is drawn only with her conversation, and another of her tabs may be open by the time the picture is there.

/** `up`: one is on its way. `goesWith`: what stood in the line as its owner sent it meanwhile: the two go together, once the picture is there. `last`: how the last one is written in a message. */
interface Going { up: boolean; goesWith: string | null; last: string | null }
let now: Going = { up: false, goesWith: null, last: null };
const drawn = new Set<() => void>();
export const picture = {
  get: (): Going => now,
  subscribe: (fn: () => void): (() => void) => { drawn.add(fn); return () => { drawn.delete(fn); }; },
  set: (next: Partial<Going>): void => { now = { ...now, ...next }; for (const fn of drawn) fn(); },
};
/** It comes under the words, on a line of its own. */
export const withPicture = (words: string, markdown: string): string => `${words ? `${words}\n` : ''}${markdown}\n`;
