// What the owner answered the supervisor and she may still be acting on (H-12, AC-2): while there is any, no act of hers counts
// as one without a card. On the hub's file, by card, so a hub that starts in the middle of her turn knows it, and so does the
// other hub of a release. Where the records cannot tell, an answer stays longer: the count can be too low, never too high.
import type { FleetEvent } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';

/** `answered`: she has not been seen to hear it. `taken`: she has, and works on it. `stopped`: that turn ended. */
type Stage = 'answered' | 'taken' | 'stopped';
const readStage = (v: unknown): Stage => (v === 'answered' || v === 'stopped' ? v : 'taken');

export class Answers {
  /** `waits`: whether this card's asker has still to hear the owner's answer, by the desk that keeps it (cards/). */
  constructor(private readonly hub: Pick<Hub, 'db' | 'sessions'>, private readonly waits: (card: string) => boolean) {}

  private get file() { return this.hub.db.state('measure.answers', readStage); }

  /** One whose record does not read counts too. */
  any(): boolean { return this.file.count() > 0; }

  /** Claude Code asks the owner something in her own session, or they answered it: what she does then follows from that. */
  asked(sessionId: string): void { this.file.set(`question:${sessionId}`, 'taken'); }

  hear(e: FleetEvent): void {
    const role = e.sessionId ? this.hub.sessions.get(e.sessionId)?.role : undefined, card = String(e.data.card);
    switch (e.kind) {
      // From the owner's tap on: she can read it with her own tool before Fleet's note brings it. A worker's card is not hers to
      // act on; one of a session this hub does not know may be.
      case 'audit.card.answer': if (e.sessionId && role !== 'worker') this.file.set(card, 'answered'); break;
      // Her note went in, also with other words beside it, which leaves its prompt without the mark.
      // One given up on, which she gets as she asks the same again (`asked`), she has from now, whatever became of it here before.
      case 'audit.card.told': case 'audit.card.lost': if (e.data.asked === true) this.file.set(card, 'taken'); else this.file.update(card, (was) => (was === 'answered' ? 'taken' : was)); break;
      case 'hook.UserPromptSubmit': if (role === 'supervisor') this.prompted(e.data); break;
      case 'hook.Stop': if (role === 'supervisor') this.stopped(); break;
      default:
    }
  }

  /**
   * Her next prompt from the owner, or the next answer of theirs that Fleet brings her, ends what the turns before it were about, once
   * those stopped. Not a note of Fleet's about anything else (a release, outside events: E-12), which comes in the middle of her work; nor
   * one of her own, nor one that nobody sent through Fleet: a background agent she started for the answer reports back so. Nor does a new
   * process or session of hers: it goes on with the work.
   */
  private prompted({ sentBy, ownerAnswer }: FleetEvent['data']): void {
    if (sentBy === 'human' || (sentBy === 'system' && ownerAnswer)) this.move('stopped', null);
    const card = (ownerAnswer as { card?: unknown } | undefined)?.card;
    if (typeof card === 'string') this.file.set(card, 'taken');
  }

  /**
   * Her turn stopped. An answer she was not seen to hear is over with it too once its card waits for that no more: it was told while
   * nobody here heard so (a hub of an older release, one that died, a write that failed), and would hold every act of hers for good.
   */
  private stopped(): void {
    for (const [key, stage] of this.file.all()) if (stage === 'answered' && !this.waits(key)) this.file.set(key, 'taken');
    this.move('taken', 'stopped');
  }

  private move(from: Stage, to: Stage | null): void {
    for (const [key, stage] of this.file.all()) if (stage === from) this.file.update(key, (now) => (now === from ? to : now));
  }
}
