// The hub's memory, wired (RFC 002 §3): every event the hub records is offered to memory (episodeOfEvent decides), a
// forgotten session takes its episodes with it, what is kept from a session follows it into its domain (A-18), the indexer embeds new rows on a timer and right after they land, and
// episodes older than the retention are pruned daily. The embedder is Gemini on the owner's key only when the owner
// turned it on (FLEET_MEMORY_EMBED=gemini): it sends session text to Google, so the default is words only.
import type { FleetEvent } from '@fleet/protocol';
import type { Gemini } from '@fleet/gemini';
import { createIndexer, type Embedder, type Indexer, type MemoryStore } from '@fleet/memory';
import type { Hub } from '../fleet/index.ts';
import { domainFrom, episodeOfEvent } from './episodes.ts';

export interface MemoryConfig {
  /** Episodes older than this many days are deleted (facts are kept until replaced or forgotten). */
  retentionDays: number;
  /** How often the indexer looks for rows without a vector. */
  tickMs: number;
}

/** Gemini's embeddings as the memory's Embedder port, `dims` numbers per text, at most 100 texts a call. */
export function geminiEmbedder(gemini: Gemini, dims: number): Embedder {
  return {
    model: gemini.models.embed,
    dims,
    embed: (texts, task, titles) => gemini.embed({ texts, dims, task, titles }),
  };
}

export class MemoryFeed {
  private readonly indexer: Indexer | null;
  private timer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private readonly onEvent = (ev: FleetEvent) => this.take(ev);

  constructor(private readonly hub: Hub, readonly store: MemoryStore, readonly embedder: Embedder | null, private readonly cfg: MemoryConfig) {
    this.indexer = embedder ? createIndexer({ store, embedder, log: (l) => console.error(`[fleet-hub] ${l}`) }) : null;
  }

  start(): void {
    this.hub.bus.on('event', this.onEvent);
    // A hub handing over to a newer release (ADR-006) leaves indexing to the hub with the port (one memory.db).
    if (this.indexer) this.timer = setInterval(() => { if (!this.hub.handingOver) void this.indexer!.tick(); }, this.cfg.tickMs);
    this.prune();
    this.pruneTimer = setInterval(() => { this.prune(); if (!this.hub.handingOver) this.refile(); }, 86_400_000);
    this.timer?.unref?.();
    this.pruneTimer.unref?.();
  }

  /**
   * This hub holds the port: what is kept from every session it lists is filed in that session's domain, for the rows no event
   * will move: those from before domains were kept here, and what the release before this one wrote or did not move.
   */
  serve(): void { this.refile(); }

  stop(): void {
    this.hub.bus.off('event', this.onEvent);
    if (this.timer) clearInterval(this.timer);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.timer = this.pruneTimer = null;
  }

  /**
   * One recorded event: memory when it is a prompt or a reply; a forgotten session's episodes go (not those of one whose
   * forget failed, audited with `failed`: it is still there). A session whose domain was recorded or corrected takes what is
   * kept from it along (A-18 AC-6), into the domain the hub's registry says: an event's data may be a computer's word. Never throws.
   */
  take(ev: FleetEvent): void {
    try {
      if (ev.kind === 'audit.forget' && ev.sessionId) { if (!ev.data.failed) this.store.dropSession(ev.sessionId); return; }
      const s = ev.sessionId ? this.hub.sessions.get(ev.sessionId) : undefined;
      if (ev.kind === 'session.domain' || ev.kind === 'audit.domain') { if (s) this.store.moveSession(s.id, domainFrom(s)); return; }
      const e = episodeOfEvent(ev, s, s ? this.hub.nodes.get(s.nodeId) : undefined);
      if (e && this.store.addEpisode(e) && this.indexer) void this.indexer.tick();
    } catch (err) {
      console.error('[fleet-hub] memory could not record an event:', err instanceof Error ? err.message : err);
    }
  }

  private refile(): void {
    try {
      this.store.moveSessions([...this.hub.sessions.values()].map((s) => [s.id, domainFrom(s)] as const));
    } catch (err) {
      console.error('[fleet-hub] memory could not file what it keeps by domain:', err instanceof Error ? err.message : err);
    }
  }

  private prune(): void {
    try {
      this.store.pruneEpisodes(new Date(Date.now() - this.cfg.retentionDays * 86_400_000).toISOString());
    } catch (err) {
      console.error('[fleet-hub] memory prune failed:', err instanceof Error ? err.message : err);
    }
  }
}
