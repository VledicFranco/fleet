// The owner's answers to what a session or a task asks (a permission, a folder's trust, another account, a task's check), to a rule they are
// offered and to a suggestion, their taking a rule back and starting a worker again, and the buttons of a plugin's card, each with an id its page made up for it (`mark`). A browser sends a request once more by itself when its line is cut before any reply, and by then what was asked
// is over: it would be refused, and the page would say that an answer that counted did not, or it would be given to what is asked now, and move
// a session twice. So an answer is given once, and one sent again is told what became of it the first time. The id is written down before
// anything is done, in the file two hubs of a release share (once.ts); what was answered is not.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from '@fleet/plugin-kit';
import { MARK_KEPT_MS, MessageMark } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import { firstOf, hashOf } from './once.ts';
import type { Ctx } from './router.ts';

/** How long one sent again waits for what the hub before this one makes of it, which has 5 s to end (Hub.standby). */
const ELSEWHERE_MS = 10_000;
/** How many of its last replies a hub has at hand: a browser sends one again within seconds. */
const REPLIES = 50;

/** `asked`: a hash of what was sent with the id, never its words. `became`: how it ended; `error`: refused, in the words its sender got. */
const Given = z.object({ asked: z.string(), at: z.number(), became: z.object({ status: z.number(), error: z.string().optional() }).optional() });
type Given = z.infer<typeof Given>;
const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class Answers {
  /** Those this hub is about. */
  private readonly flying = new Map<string, Promise<unknown>>();
  /** What this hub replied last, by mark, for what cannot be told from how things stand by now: what a plugin's button said, and the name it is taken back by. */
  private readonly replies = new Map<string, unknown>();

  constructor(private readonly hub: Pick<Hub, 'db'>, private readonly elsewhereMs = ELSEWHERE_MS) {}

  private get kept(): FeatureState<Given> { return this.hub.db.state('answers.marks', (v) => Given.parse(v)); }

  /**
   * Gives the answer `c` brings with `give`, the first time its mark comes. Any other time it gets what became of that: the same reply while it is
   * on its way, then its refusal in the same words, or `now`, the reply as it is by now (`first`: what it was, where this hub still has it). One without a mark is given each time it comes.
   * Among what fails (O-4) it counts once, as it ends. `serves` throws where another hub of a release serves by now: that says nothing of the
   * answer, so it is asked before the mark is written down, and the hub that serves answers the same request itself.
   */
  async once<T>(c: Pick<Ctx, 'actor' | 'body' | 'url' | 'countOnce'>, give: () => T | Promise<T>, now: (first: T | undefined) => T, serves: () => void = () => undefined): Promise<T> {
    if (c.body.mark === undefined) return give();
    if (c.actor !== 'human') throw new HttpError(403, 'only the owner gives an answer its mark');
    const { data: mark } = MessageMark.safeParse(c.body.mark);
    if (mark === undefined) throw new HttpError(400, 'mark is a text of 1 to 64 characters');
    const mine: Given = { asked: hashOf(JSON.stringify([c.url.pathname, c.body])), at: Date.now() };
    if (!this.kept.get(mark)) serves();
    let first: Given;
    try { first = firstOf(this.kept, mark, mine, MARK_KEPT_MS); } catch (e) { throw new HttpError(507, `not given: Fleet could not write down that it was going to (${said(e)})`); }
    if (first.asked !== mine.asked) throw new HttpError(409, 'this mark came with another answer: give each its own');
    const ended = c.countOnce();
    if (first !== mine) return (this.flying.get(mark) as Promise<T> | undefined) ?? this.again(mark, now, ended);
    const given = (async () => give())();
    this.flying.set(mark, given);
    try {
      const reply = await given;
      this.replies.set(mark, reply);
      if (this.replies.size > REPLIES) this.replies.delete(this.replies.keys().next().value!);
      this.keep(mark, { ...mine, became: { status: 200 } });
      return reply;
    } catch (e) {
      const became = e instanceof HttpError ? { status: e.status, error: e.forOwner ?? e.message } : { status: 500, error: said(e) };
      ended(became.status);
      this.keep(mark, { ...mine, became });
      throw e;
    } finally { this.flying.delete(mark); }
  }

  /** A disk that is full by now takes nothing from the reply: sent again, nobody knows then what became of it. */
  private keep(mark: string, given: Given): void {
    try { this.kept.set(mark, given); } catch (e) { console.error(`[fleet-hub] what became of an answer could not be written down: ${said(e)}`); }
  }

  /** What became of it the first time. That counted then; what goes wrong as it is told counts now. */
  private async again<T>(mark: string, now: (first: T | undefined) => T, ended: (status: number) => void): Promise<T> {
    let told: HttpError | undefined;
    try {
      for (const end = Date.now() + this.elsewhereMs; ; await sleep(100)) {
        const became = this.kept.get(mark)?.became;
        if (became?.error !== undefined) throw told = new HttpError(became.status, became.error);
        if (became) return now(this.replies.get(mark) as T | undefined);
        // The hub that died over it, or could not write it down, may not have counted it.
        if (Date.now() >= end) throw new HttpError(504, 'what became of this is not known: look at how it stands before you do it again');
      }
    } catch (e) {
      if (e !== told) ended(e instanceof HttpError ? e.status : 500);
      throw e;
    }
  }
}
