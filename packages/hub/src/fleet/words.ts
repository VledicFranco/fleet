// What Claude writes in the workers' running turns (ADR-043): in memory alone, as far as their computers have told it, for the owner's pages alone. A page that connects gets all
// there is, then what comes of it. A message goes from here once it is filed as an event, and all of a session's once its turn ends (not one of another conversation of its claude, `aside`): the Stop event brings the answer. The
// supervisor is given none of it (api/common.ts, `eventsFor`), and memory, tasks and the digest read neither this nor its events.
import type { EventEmitter } from 'node:events';
import { WORDS_KEPT, withMore, type FleetEvent, type HubToBrowser, type SessionInfo, type Words } from '@fleet/protocol';
import type { FromNode } from './intake.ts';

const OVER: ReadonlySet<string> = new Set(['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit', 'session.started', 'session.exited']);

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

  /** A computer tells only of its own workers. */
  fromNode(nodeId: string, m: FromNode): void {
    if (m.t !== 'words') return;
    const { sessionId, said } = m, s = this.hub.sessions.get(sessionId);
    if (s?.nodeId !== nodeId || s.role !== 'worker') return;
    const had = this.said.get(sessionId) ?? [], now = withMore(had, said);
    if (now === had) return;
    if (now.length) this.said.set(sessionId, now); else this.said.delete(sessionId);
    this.pages({ t: 'words', said: [{ sessionId, said }] });
  }

  private heard(e: FleetEvent): void {
    const had = e.sessionId ? this.said.get(e.sessionId) : undefined;
    if (!had) return;
    const left = OVER.has(e.kind) && e.data.aside !== true ? [] : e.kind === WORDS_KEPT ? had.filter((w) => w.id !== e.data.id) : had;
    if (left.length) this.said.set(e.sessionId!, left); else this.said.delete(e.sessionId!);
  }
}
