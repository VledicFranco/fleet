// Where the words of the sessions' running turns go (ADR-043): to the hub on the link, if its welcome says that it shows them, and all of them again each time it welcomes this
// node. While no hub is there none goes; what was filed meanwhile waits in the outbox, as every event does.
import { tellsWords } from '@fleet/claude';
import type { HubToNode, MoreWords, NodeToHub } from '@fleet/protocol';

interface Speaker { readonly id: string; readonly words: { again(): void } | null }

export class WordsLine {
  /** The hub that welcomed this node last shows them. (What is filed while it is away waits for the next, which gets it before its welcome is read here: also an older one, after a rollback.) */
  private shown = false;

  constructor(private readonly host: { version(): string | null; send(m: NodeToHub): void; sessions(): Iterable<Speaker> }) {}

  get told(): boolean { return tellsWords(this.host.version()); }
  read(): boolean { return this.shown; }
  live(s: { id: string }, said: MoreWords[]): void { this.host.send({ t: 'words', sessionId: s.id, said }); }

  heard(m: HubToNode): void {
    if (m.t !== 'welcome') return;
    this.shown = m.words === true;
    if (this.shown) for (const s of this.host.sessions()) s.words?.again();
  }
}
