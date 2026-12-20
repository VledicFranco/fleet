// The digest as text, pure (A-17): sections in the order she needs them, each with as many records as it may show and
// as fit, and how many it left out. A record is one line, and what somebody wrote stands in it between « »: no text can
// begin a line, a heading or a section of its own, so none can pass for Fleet's voice.
import { clip, type Integrity, oneLine } from '@fleet/harness';
import { redact } from '@fleet/memory';

/**
 * The most characters a digest has. Claude Code puts at most 10,000 of a hook's text into the conversation; past that
 * it keeps the text in a file and shows the path and the first 2,000 (https://code.claude.com/docs/en/hooks, «JSON
 * output»). Under it, with room to spare, and little enough to read on every start.
 */
export const DIGEST_MAX = 8000;

/** One record. `at`: when it last changed, absent when nobody knows. `integrity`: the least trusted of the words it quotes, `principal` for none. */
export interface Item { text: string; at?: string; integrity: Integrity }

export interface Section {
  title: string;
  /** The most useful first. */
  items: readonly Item[];
  /** How many there are, when that is more than `items`. */
  total?: number;
  /** The most it shows, however much room there is. */
  most: number;
  /** Which tool shows the others. */
  rest: string;
  /** Said instead of «None.», when that would claim more than is known. */
  away?: string;
}

/** Somebody's words inside a record's line: one line, cut to `max`, no secret in it, and unable to close its own quotes. */
export function quote(text: string, max: number): string {
  const line = oneLine(redact(text).text).replaceAll('«', '"').replaceAll('»', '"');
  const cut = clip(line, max);
  return `«${cut}${cut === line ? '' : '…'}»`;
}

function render(s: Section, shown: number): string {
  const total = Math.max(s.total ?? 0, s.items.length);
  if (!total) return `## ${s.title}\n${s.away ?? 'None.'}`;
  const left = total - shown;
  return [`## ${s.title} (${total})`, ...s.items.slice(0, shown).map((i) => `- ${i.text}`), ...(left ? [`- ${shown ? `and ${left} more` : `${left} left out`}: ${s.rest}`] : [])].join('\n');
}

/** The whole digest and the records it shows. Every section is named, whatever fits of it. */
export function digestText(head: string, sections: readonly Section[], max = DIGEST_MAX): { text: string; shown: Item[] } {
  const shown = sections.map(() => 0);
  const text = () => [head, ...sections.map((s, i) => render(s, shown[i]))].join('\n\n');
  sections.forEach((s, i) => {
    while (shown[i] < Math.min(s.most, s.items.length)) {
      shown[i]++;
      if (text().length > max) { shown[i]--; return; } // what comes after it may still fit
    }
  });
  return { text: text(), shown: sections.flatMap((s, i) => s.items.slice(0, shown[i])) };
}
