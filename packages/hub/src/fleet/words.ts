// What Claude writes in the workers' running turns (ADR-043): in memory alone, as far as their computers have told it, for the owner's pages alone. A page that connects gets all
// there is, then what comes of it. A message goes from here once it is filed as an event, and all of a session's once its turn ends (not one of another conversation of its claude, `aside`): the Stop event brings the answer. The
// supervisor is given none of it (api/common.ts, `eventsFor`), and memory, tasks and the digest read neither this nor its events.
import type { EventEmitter } from 'node:events';
import { endsWords, WORDS_KEPT, withMore, type FleetEvent, type HubToBrowser, type SessionInfo, type Words } from '@fleet/protocol';
import type { FromNode } from './intake.ts';

export interface WordsHub {
  readonly bus: EventEmitter;
  readonly sessions: ReadonlyMap<string, SessionInfo>;
  browserChannel(greeting: () => HubToBrowser): (m: HubToBrowser) => void;
}

export class LiveWords {
  private readonly said = new Map<string, readonly Words[]>();
  private readonly pages: (m: HubToBrowser) => void;

  constructor(private readonly hub: WordsHub) {
    this.pages = hub.browserChannel(() => ({ t: 'words', said: [...this.said].map(([sessionId, said]) => ({ sessionId, said: said.map((w) => ({ ...w, from: 0 })) })) }));
    hub.bus.on('event', (e: FleetEvent) => this.heard(e));
    hub.bus.on('session.removed', (id: string) => { this.said.delete(id); });
  }

  /** A computer tells only of its own workers: of those that are on it, as far as the hub knows. */
  private tellsOf(nodeId: string, sessionId: string | null | undefined): boolean {
    const s = this.hub.sessions.get(sessionId ?? '');
    return s?.nodeId === nodeId && s.role === 'worker';
  }

  /**
   * Whether an event of a computer's is taken: what a session's Claude wrote as above, and what ends that from any computer but where the session is known to be on another, as the pages go by it too.
   * By its kind alone: a page takes the answer of a `Stop` that calls itself another conversation's (`aside`) as well.
   */
  takes(nodeId: string, e: Pick<FleetEvent, 'kind'> & { sessionId?: string | null }): boolean {
    if (e.kind === WORDS_KEPT) return this.tellsOf(nodeId, e.sessionId);
    return !endsWords({ kind: e.kind }) || (this.hub.sessions.get(e.sessionId ?? '')?.nodeId ?? nodeId) === nodeId;
  }

  fromNode(nodeId: string, m: FromNode): void {
    if (m.t !== 'words' || !this.tellsOf(nodeId, m.sessionId)) return;
    const { sessionId, said } = m;
    const had = this.said.get(sessionId) ?? [], now = withMore(had, said);
    if (now === had) return;
    if (now.length) this.said.set(sessionId, now); else this.said.delete(sessionId);
    this.pages({ t: 'words', said: [{ sessionId, said }] });
  }

  private heard(e: FleetEvent): void {
    const had = e.sessionId ? this.said.get(e.sessionId) : undefined;
    if (!had) return;
    const left = endsWords(e) ? [] : e.kind === WORDS_KEPT ? had.filter((w) => w.id !== e.data.id) : had;
    if (left.length) this.said.set(e.sessionId!, left); else this.said.delete(e.sessionId!);
  }
}
