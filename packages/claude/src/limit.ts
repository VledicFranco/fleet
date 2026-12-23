// Claude Code's notice that the usage has run out, as the same words however wide the terminal is: classify.ts reads it off the screen, the
// node out of the StopFailure hook, and what tells an old notice from a new one is those words. Claude Code breaks its texts itself, at their
// words, and sets the rest in. xterm's mark for a wrapped line does not tell those lines: in the recorded run at 60 and 30 columns
// (docs/spikes/tui-web/results/2026-12-20-box-windows) only those have it that follow a line filled to its last column, and the prompt box
// under a full rule has it too. Nor is all that stands under the notice part of it: what Claude Code offers there («/upgrade to increase
// your usage limit.») stands in the same place, and comes and goes. So the notice goes on in the next line only as far as its own words
// are known: the time it names, written as 2.1.112's published source writes it.

/** Between two words: blanks, or the end of the line that a narrow terminal breaks there. */
const LINE_END = String.raw`[^\S\n]*\n[^\S\n]*`, GAP = `(?:[^\\S\\n]+|${LINE_END})`;
const broken = (words: string): string => words.replaceAll(' ', GAP);
/** «· resets 3am (UTC)», «· resets Dec 16 at 10pm», «· resets Jan 2, 2027, 3:30pm (Etc/Port-of-Call)»: a zone that is longer than the line is broken anywhere. */
const TIME = broken(String.raw` ?[·∙|] ?resets (?:[a-z]{3} \d{1,2}(?:, \d{4})?(?:,| at) )?\d{1,2}(?::\d\d)?[ap]m\b(?: \((?:(?:${LINE_END})?[\w/+:-])+(?:${LINE_END})?\))?`);
/** Of a limit without a name («You've hit your limit · resets 3am (UTC)», where usage beyond the plan was refused) the time is part of what it is known by: without one those words are anybody's. */
const LIMIT = String.raw`(?:You've hit your (?:(?:[\w.-]+ ){1,4}limit|limit(?=${TIME}))|(?:(?:Claude|Fable|Opus|Sonnet|Haiku)(?: [\d.]+)? )?(?:usage|session|weekly|5-hour) limit reached)`;
/**
 * At the start of a line, or behind «⎿» with a space and a no-break space, as Claude Code draws it: the same words inside somebody's sentence are no notice. Its first words may be
 * broken only behind «⎿», or a sentence that a narrow terminal breaks there would pass for one. Behind them comes the time, a full stop, a sign that sets more words apart, or nothing.
 */
const NOTICE = new RegExp(String.raw`^(?:[^\S\n]|⎿)*((?:${LIMIT}|(?<=⎿[^\S\n]*)${broken(LIMIT)})(?:${TIME}|\.|(?=[^\S\n]*(?:[·∙|]|$))))`, 'gim');

/** The words of the last limit notice in it (one above it is older), or null. What a notice says beyond its limit and its time is left out: nothing tells where that ends on a narrow terminal. */
export function limitNotice(text: string): string | null {
  const notice = [...text.matchAll(NOTICE)].at(-1)?.[1];
  return notice?.replace(/\s+/g, ' ').replace(/\(.*/, (zone) => zone.replaceAll(' ', '')) ?? null;
}

// Between a new width and Claude Code's own drawing for it the terminal alone breaks the notice, wherever its line ends. A break inside a word reads
// as a blank there («your ses sion limit»), or ends the reading before the time. So two readings are compared without their blanks, and by their start.
const bare = (words: string): string => words.replaceAll(' ', '');

/** Whether what was read is this notice, or as much of it as a line cut inside a word leaves to read. */
export const isNotice = (read: string, notice: string): boolean => bare(notice).startsWith(bare(read));

/** Of two readings of one notice the one that no line cut, or cut less: all its words, and no blank inside one. Null: they are two notices. */
export function oneNotice(a: string, b: string): string | null {
  const [best, other] = [a, b].sort((x, y) => bare(y).length - bare(x).length || x.length - y.length);
  return isNotice(other, best) ? best : null;
}
