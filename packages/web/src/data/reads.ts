// Whether a session has read a message, by the prompts it took since: the words of one stand in them. Images alone look like any others, so those
// are counted, in the order they were sent.
import { promptWords, withoutPictures } from '@fleet/protocol/browser';
import { sumOf } from './sum.ts';
import { wsManager } from './ws.ts';

/** What a message with images is known by. */
export interface Counted {
  /** The newest event this page had as it was sent, of any session: only one after that can show it. */
  after?: number;
  /** Which prompt its session had last then (sum.ts). */
  had?: string;
  /** How many images of messages sent before it that session had not read by then: they are read first. */
  ahead?: number;
}

const lines = (text: string): string => `\n${text.split('\n').map(promptWords).filter(Boolean).join('\n')}\n`;
/** Whether a session took these words, by the last prompt it had: they are whole lines of it, for those that waited for its turn go in as one, one per line. */
export const reads = (prompt: string, text: string): boolean => lines(prompt).includes(lines(text));

/** A prompt by its beginning, for an event holds no more of it (node session/signals.ts). */
const begins = (prompt: string): string => sumOf(prompt.slice(0, 2000));
/** The prompts with images that this page heard a session took: how many each had, by its event and by its beginning. It stays as the page's list of events forgets the oldest. */
interface Heard { upTo: number; pictures: Array<{ id: number; n: number }>; told: Map<string, number> }
const heard = new Map<string, Heard>();
function hear(session: string): Heard {
  const h: Heard = heard.get(session) ?? { upTo: 0, pictures: [], told: new Map() };
  heard.set(session, h);
  for (const e of wsManager.getState().events) {
    if (e.id <= h.upTo || e.sessionId !== session || e.kind !== 'hook.UserPromptSubmit' || typeof e.data.prompt !== 'string') continue;
    const n = withoutPictures(e.data.prompt).pictures;
    h.upTo = e.id;
    if (n) { h.pictures.push({ id: e.id, n }); h.told.set(begins(e.data.prompt), n); }
  }
  return h;
}

/**
 * How many images a session read since then. Its last prompt (`prompt`) counts too where no event told of it, or not of all of it: a page that connects again gets the newest events, of all
 * sessions, and maybe not that one. An event comes a moment before its session says that this is its last prompt: that is one before it until then, and counted.
 */
function readSince(session: string, prompt: string, { after = 0, had }: Counted): number {
  const { pictures, told } = hear(session), missed = had === undefined || sumOf(prompt) === had ? 0 : withoutPictures(prompt).pictures - (told.get(begins(prompt)) ?? 0);
  return pictures.reduce((all, p) => (p.id > after ? all + p.n : all), Math.max(0, missed));
}

/** Whether its session has read a message, whose words can be none. */
export function readsIt(prompt: string, x: Counted & { session: string; text: string; pictures?: readonly unknown[] }): boolean {
  return x.text.trim() ? reads(prompt, x.text) : readSince(x.session, prompt, x) >= (x.ahead ?? 0) + (x.pictures?.length ?? 1);
}

/** The message with images that was sent last to each session, and how many images are read once it is. */
const line = new Map<string, Counted & { until: number }>();
/** `n` images go to a session with a message: what it is known by. `prompt`: its session's last. `free`: nothing waits there. `out`: it was not taken after all. */
export function counted(session: string, n: number, prompt: string, free: boolean): Counted & { out: () => void } {
  const before = line.get(session), ahead = free || !before ? 0 : Math.max(0, before.until - readSince(session, prompt, before));
  const mine = { after: wsManager.getState().events.at(-1)?.id ?? 0, had: sumOf(prompt), ahead, until: ahead + n };
  line.set(session, mine);
  return { after: mine.after, had: mine.had, ahead, out: () => { mine.until -= n; } };
}
