// The owner's phone, as a journey uses it: every touch is counted, every look counts the words that are in sight. It does only
// what a hand can do, through what stands on the page, and knows none of the page's inside but the names its parts go by in tests.
import type { Browser, Locator, Page } from '@playwright/test';
import { swipe } from '../ui.ts';
import { Day } from './day.ts';
import type { Step, Walk } from './rules.ts';
import { wordsInSight, type Seen } from './sight.ts';

/** The one phone the limits are for; its letters are those of local CI's image (README). */
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC' } as const;
/** How long the page gets to answer a touch, or to show what a journey waits for. Never in the seconds: how fast the computer is, S-7 and S-19 measure. */
const PATIENCE_MS = 20_000;
/** A screen is read once it says the same for this long. */
const STILL_MS = 1200;

/** A whole part of the page, by the name the report gives it. More than one place where the canvas draws a part in pieces. */
export interface Part { name: string; at: Locator[] }

/** What the owner does in one step. */
interface Does {
  taps?: Locator[];
  /** Types it where the last tap put the keyboard. */
  says?: string;
  /** Moves this list on by nearly all it shows; of what it is read after, only what came into sight. */
  swipes?: Locator;
  /** What happens meanwhile, without the owner. */
  meanwhile?: () => Promise<unknown>;
  reads?: Part;
  /** The journey stops here unless what is read says so. */
  until?: RegExp;
}

const wordsOf = (seen: readonly Seen[]): string => seen.map((s) => s.word).join(' ');

/** Thrown where a journey cannot go on: `walked` turns it into the step where it stops. */
class NoWayOn extends Error {}

export class Phone {
  readonly steps: Step[] = [];
  private seen: Seen[] = [];
  private constructor(readonly page: Page, private readonly url: string, private readonly step: { now: string }) {}

  /** Walks a journey to its end, or to where it stops. `day`: the clock the page goes by. */
  static async walked(browser: Browser, fleet: { url: string }, day: Day, journey: (phone: Phone) => Promise<void>): Promise<Walk> {
    const context = await browser.newContext(PHONE);
    try {
      await context.addInitScript(day.script);
      const phone = new Phone(await context.newPage(), fleet.url, { now: '' });
      try { await journey(phone); } catch (e) {
        if (!(e instanceof NoWayOn) && (e as Error).name !== 'TimeoutError') throw e;
        console.log(`stopped at «${phone.step.now}»: ${(e as Error).message}`);
        return { steps: phone.steps, stops: phone.step.now };
      }
      return { steps: phone.steps };
    } finally { await context.close(); }
  }

  /** The whole screen: the first look. */
  get screen(): Part { return { name: 'the whole screen', at: [this.page.locator('body')] }; }
  part(name: string, ...testIds: string[]): Part { return { name, at: testIds.map((id) => this.page.getByTestId(id)) }; }

  /** Fleet is opened, and nothing read yet. */
  async opens(): Promise<void> {
    this.step.now = 'opens Fleet';
    await this.page.goto(this.url);
    await this.still(this.screen);
  }

  async does(does: string, { taps = [], says, swipes, meanwhile, reads, until }: Does): Promise<void> {
    this.step.now = does;
    for (const t of taps) await t.tap({ timeout: PATIENCE_MS });
    if (says) await this.page.keyboard.type(says);
    if (swipes) await this.swipe(swipes);
    await meanwhile?.();
    const step: Step = { does, reads: reads?.name ?? null, words: 0, touches: taps.length + (swipes ? 1 : 0), said: says ? says.split(' ').length : 0 };
    this.steps.push(step);
    if (!reads) return;
    const before = new Set(swipes ? this.seen.map((s) => s.at) : []);
    this.seen = await this.still(reads, until);
    step.words = this.seen.filter((s) => !before.has(s.at)).length;
    if (until && !this.read(until)) throw new NoWayOn(`${reads.name} says «${wordsOf(this.seen)}», not ${until}`);
  }

  /**
   * One swipe moves a list on by three quarters of what it shows. The finger moves it; where it then comes to rest depends on how
   * busy the computer is, by a line or two, and is made the same each time.
   */
  private async swipe(list: Locator): Promise<void> {
    const place = () => list.evaluate((e) => ({ top: e.scrollTop, high: e.clientHeight, last: e.scrollHeight - e.clientHeight }));
    const { top, high, last } = await place();
    await swipe(this.page, list, -.8 * high, .4 * high);
    for (let was = NaN, now = (await place()).top; now !== was; was = now, now = (await place()).top) await this.page.waitForTimeout(200);
    if ((await place()).top <= top) throw new NoWayOn('the finger moved nothing');
    await list.evaluate((e, to) => { e.scrollTo({ top: to, behavior: 'instant' }); }, Math.min(top + Math.round(.75 * high), last));
  }

  /** Reads `list` on, swipe by swipe, as `reads` shows it: until it says `until`, or to its end. */
  async readsOn(does: string, list: Locator, reads: Part, until?: RegExp): Promise<void> {
    for (let i = 1; !until || !this.read(until); i++) {
      if (await list.evaluate((e) => e.scrollTop + e.clientHeight >= e.scrollHeight - 1)) {
        if (until) throw new NoWayOn(`${reads.name} never says ${until}`);
        return;
      }
      await this.does(`${does} (${i})`, { swipes: list, reads });
    }
  }

  /** What the journey is for has happened; it stops at its last step when it does not. */
  async done(what: string, is: () => Promise<boolean>): Promise<void> {
    for (const end = Date.now() + PATIENCE_MS; !await is(); await this.page.waitForTimeout(100)) if (Date.now() > end) throw new NoWayOn(`waited for ${what}`);
  }

  /** Whether the last look said it. */
  private read(what: RegExp): boolean { return what.test(wordsOf(this.seen)); }

  /** The words of a part once they stay as they are, and say `until`; what they are when they do not get there. A number in them may go on, as «21s ago» does. */
  private async still(part: Part, until?: RegExp): Promise<Seen[]> {
    const end = Date.now() + PATIENCE_MS;
    for (let was = '', since = 0; ;) {
      const seen = (await Promise.all(part.at.map((l) => l.evaluate(wordsInSight, undefined, { timeout: PATIENCE_MS })))).flat();
      const words = wordsOf(seen), now = words.replace(/\d+/g, '0');
      if (now !== was) { was = now; since = Date.now(); }
      if ((Date.now() - since >= STILL_MS && (!until || until.test(words))) || Date.now() > end) return seen;
      await this.page.waitForTimeout(100);
    }
  }

  /** The page is put in a pocket, or taken out of it after `minutes` as the page's clock counts them. */
  async pocket(minutes: number, meanwhile: () => Promise<unknown>): Promise<void> {
    const turn = (hidden: boolean) => this.page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await turn(true);
    await meanwhile();
    await this.page.evaluate(Day.moved(minutes * 60_000));
    await turn(false);
  }
}
