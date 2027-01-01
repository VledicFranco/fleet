// What stands at the top of the view of a conversation that is read, and how far it went since (reading.tsx): by that it is known what a browser scrolled by itself, and what the reader did.

/** A line, or something in one, and how far down it was. */
export interface Stands { e: HTMLElement; y: number }

/** How far down `lines` it is laid out: what comes in with a motion is there already. */
const laid = (e: HTMLElement, lines: HTMLElement): number => {
  const down = (n: HTMLElement | null): number => (n ? n.offsetTop + down(n.offsetParent as HTMLElement | null) : 0);
  return down(e) - down(lines);
};

/** Whether it is laid out in the flow, and so goes where that goes: not what is kept in sight or put at a place of its own (the note over what did not load, `.lys-history-note`), which is further down `lines` at every scroll. */
const flows = (e: HTMLElement): boolean => !/sticky|fixed|absolute/.test(getComputedStyle(e).position);

/** What is at the top of the view and a browser keeps in place as well, by its own rule (CSS scroll anchoring): from the line there down to the first thing in it that begins in sight, innermost first. */
export function topmost(box: HTMLElement, lines: HTMLElement): Stands[] {
  // (`flows` last: it is asked of the one that is found alone, and seldom of another.)
  const edge = box.getBoundingClientRect().top, all: Stands[] = [];
  for (let e: HTMLElement | undefined = lines, y = -Infinity; e && y < edge;) {
    e = ([...e.children] as HTMLElement[]).find((c) => 'offsetTop' in c && c.getBoundingClientRect().bottom > edge && flows(c));
    if (e) { y = e.getBoundingClientRect().top; all.unshift({ e, y: laid(e, lines) }); }
  }
  return all;
}

/** How far down the innermost of these that is still there has gone since. */
export function slid(all: readonly Stands[], lines: HTMLElement): number {
  const at = all.find(({ e }) => lines.contains(e));
  return at ? laid(at.e, lines) - at.y : 0;
}
