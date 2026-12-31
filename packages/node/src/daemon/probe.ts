// The /usage reading (RFC §4.6, S-11), in a hidden session on the account: wait for the prompt, type /usage, take the figures as soon as its page shows them (@fleet/claude, usage-panel.ts:
// the same on two looks in a row, no newer ones asked for, and no word that they are older ones), then leave it with Esc, as it does where it gives up. Reads the screen only; no tokens are spent. It waits by the clock and
// not by its looks, each of which takes longer on a busy computer, and says which of the things that can go wrong it was: ToldToWait is one of its own, the rest are failures.
import { classifyScreen, nextTime, usagePage, type ParsedUsage, type ScreenClass, type UsagePage } from '@fleet/claude';
import { KEYS } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';

/** How high its terminal is, which nobody looks at: the page of 2.1.358 has 38 lines, and what is below the last row is not drawn. */
export const CHECK_ROWS = 100;
/** The whole of it, so that who asked hears of it: the hub waits 90 s for a check (its api/accounts.ts), in which claude starts and ends too. */
const WHOLE_MS = 80_000;
/** From its Enter on: on a busy computer the command was seen at work for 20 s before its page came (2.1.358). */
const PAGE_MS = 60_000;
/** With neither the command at work nor its page asking for figures, for so long: none are coming. */
const NOTHING_MS = 15_000;
const LOOK_MS = 250;

/**
 * Claude Code says that the usage page may not be asked again before `until`, in ms since 1970; null: it named no time that Fleet can read. Its words are Fleet's own, for Lysica hears them
 * through a tool that gives her no line of a screen: `said` stands in them only as the clock time it was read as.
 */
export class ToldToWait extends Error {
  readonly until: number | null;
  constructor(said: string | null, now: number) {
    const until = nextTime(said ?? '', now);
    super(`It is told to wait: Claude Code says that the usage page is rate limited${until === null ? ', with no time that Fleet can read. It can be checked again an hour after it said so' : ` until ${said!.trim()}, by its computer's clock. It can be checked again once that is over`}`);
    this.until = until;
  }
}

/** Why nothing was read, by what the screen showed last. `refused`: Claude Code refused this account for its plan, which is then the likeliest reason for a screen without any figure. */
function reason(page: UsagePage | null, busy: boolean, ms: number, refused: boolean): string {
  if (refused && !page?.figures) return 'Claude Code shows no usage for this account, whose plan it refused. A payment can take a few minutes to count: check again then';
  const after = `after ${Math.round(ms / 1000)} s`;
  if (page?.loading) return `the usage page was still asking for its figures ${after}`;
  if (page?.older) return `the usage page could not refresh its figures: ${after} it had none, or older ones`;
  if (page) return `the usage page showed no figures ${after}`;
  return busy ? `the command /usage was still at work ${after}` : `the usage page did not come: ${after} it was not on the screen, nor was the command at work`;
}

/** `refused`: see `reason`. `clock`: the time and how it passes, a test's own in a test. */
export async function readUsagePanel(s: ManagedSession, { refused = false, clock = { now: Date.now, sleep } }: { refused?: boolean; clock?: { now(): number; sleep(ms: number): Promise<void> } } = {}): Promise<ParsedUsage> {
  const end = clock.now() + WHOLE_MS;
  const ready = await s.waitFor((i) => i.state === 'idle' || (i.state === 'gate' && i.gate !== 'trust') || i.state === 'exited' || !s.pty, 45_000);
  if (!s.pty) throw new Error('claude ended before its prompt was there');
  if (!ready || s.info.state !== 'idle') throw new Error(`probe could not reach the prompt (state ${s.info.state}${s.info.gate ? `/${s.info.gate}` : ''})`);
  /** (A question of Claude Code's own can come to stand over its box: nothing typed here may answer it.) */
  const free = async () => { if (classifyScreen(await s.screen()).over) throw new Error('probe met a question over the prompt box'); };
  await clock.sleep(300);
  await free();
  s.write('/usage');
  await clock.sleep(400);
  await free();
  s.write(KEYS.enter);
  const began = clock.now(), last = Math.min(end, began + PAGE_MS);
  let prev = '', seen = began, page: UsagePage | null, c: ScreenClass;
  for (;;) {
    await clock.sleep(LOOK_MS);
    // It ended: the account is being removed, or the node goes down. Nobody waits for a page that cannot come.
    if (!s.pty) throw new Error('claude ended before its usage page was read');
    const text = await s.screen(), now = clock.now();
    page = usagePage(text);
    c = classifyScreen(text);
    // (An older figure is waited over, as one that is still asked for is: it would be taken for how the account stands now.)
    const says = page && (page.limited || (page.figures && !page.loading && !page.older)) ? JSON.stringify(page) : '';
    if (says && says === prev) break;
    prev = says;
    if (c.busy || page?.loading) seen = now;
    if (now >= last || now - seen >= NOTHING_MS) { prev = ''; break; }
  }
  // (Not at a question that came to stand there meanwhile: an Esc would answer it.)
  if (!(c.over || c.menu || c.offer || c.gate || c.permission)) s.write(KEYS.esc);
  if (!prev) throw new Error(reason(page, c.busy, clock.now() - began, refused));
  if (page!.limited) throw new ToldToWait(page!.limited.until, clock.now());
  return page!.figures!;
}
