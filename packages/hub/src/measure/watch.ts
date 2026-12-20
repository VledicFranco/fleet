// Counts the cards asked of the owner and the acts done without asking, from what the hub already knows: its sessions,
// suggestions, tasks and events (docs/spec.md «The measure»). A card counts once, when it has waited GRACE_MS for the
// owner, or at once when the owner answers it sooner; one that Lysica, a rotation or Claude Code settles before that was
// never the owner's. The questions already counted and still open are kept on the hub's file as hashes, so a restart or
// a release does not count them again; a question is judged only while its computer is linked and has reported, which
// also keeps a hub that does not serve yet (a canary) or no longer does (standby) from counting.
import { createHash } from 'node:crypto';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { ANSWERED, sessionAsk, unaskedAct } from '../rules/index.ts';
import type { FeatureState } from '../store/index.ts';
import { MeasureBook } from './book.ts';

const GRACE_MS = 30_000;
const TICK_MS = 5_000;
/** How long a question that ended unanswered waits for the record of the owner's answer (a trust is recorded after it). */
const LATE_MS = 10_000;

export interface MeasureWatchOptions { graceMs?: number; tickMs?: number; now?: () => number }

interface Ask { nodeId: string; sessionId: string | null; kind: string }
/** A question not counted yet: since when it waits, and when it ended, if it did. */
interface Waiting extends Ask { since: number; ended: number | null }

/** Opaque and short: what was asked is never written to the file. */
const hash = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
const suggestionKey = (id: unknown) => hash('suggestion', String(id));
const taskKey = (id: unknown) => hash('task', String(id));
const isString = (v: unknown): string => { if (typeof v !== 'string') throw new Error('not a node id'); return v; };

export class MeasureWatch {
  readonly book: MeasureBook;
  /** The questions counted and still open: hash → its computer. */
  private readonly counted: FeatureState<string>;
  private readonly waiting = new Map<string, Waiting>();
  private timer: NodeJS.Timeout | null = null;
  private lastSeen = '';
  private readonly grace: number;
  private readonly now: () => number;

  constructor(private readonly hub: Hub, private readonly o: MeasureWatchOptions = {}) {
    this.book = new MeasureBook(hub.db);
    this.counted = hub.db.state('measure.cards', isString);
    this.grace = o.graceMs ?? GRACE_MS;
    this.now = o.now ?? Date.now;
  }

  start(): void {
    this.hub.bus.on('event', this.onEvent);
    this.hub.bus.on('changed', this.onChanged);
    this.timer = setInterval(() => this.look(), this.o.tickMs ?? TICK_MS);
    this.timer.unref();
    this.look();
  }

  stop(): void {
    this.hub.bus.off('event', this.onEvent);
    this.hub.bus.off('changed', this.onChanged);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One look at what waits for the owner: new questions start waiting, old ones count or end. */
  look(): void { this.safely(() => this.lookNow()); }

  private lookNow(): void {
    if (this.hub.handingOver) return;
    const now = this.now();
    this.book.open(now);
    const open = this.asks();
    const counted = this.counted.all();
    for (const [key, nodeId] of counted) if (!open.has(key) && this.hub.reported.has(nodeId)) this.counted.delete(key);
    for (const [key, ask] of open) {
      if (counted.has(key)) continue;
      const w = this.waiting.get(key);
      if (!w || w.ended !== null) this.waiting.set(key, { ...ask, since: now, ended: null });
      else if (now - w.since >= this.grace) this.count(key, w);
    }
    for (const [key, w] of this.waiting) {
      if (open.has(key)) continue;
      if (w.ended === null) {
        // Answered in the session's own terminal: no record says so, but the owner was typing there.
        if (w.sessionId && w.kind !== 'suggestion' && this.hub.humanIsActive(w.sessionId)) this.count(key, w);
        else w.ended = now;
      } else if (now - w.ended >= LATE_MS) this.waiting.delete(key);
    }
  }

  private count(key: string, ask: Ask): void {
    this.waiting.delete(key);
    this.counted.set(key, ask.nodeId);
    this.book.add('cards', 1, this.now());
  }

  /** Everything that asks the owner now, on computers that are linked and have reported. */
  private asks(): Map<string, Ask> {
    const out = new Map<string, Ask>();
    const live = new Map<string, SessionInfo>();
    for (const s of this.hub.sessions.values()) {
      if (s.state === 'exited' || !this.hub.reported.has(s.nodeId)) continue;
      live.set(s.id, s);
      const ask = sessionAsk(s);
      if (ask) out.set(hash('session', s.id, ask.kind, ask.about), { nodeId: s.nodeId, sessionId: s.id, kind: ask.kind });
    }
    for (const g of this.hub.db.pendingSuggestions()) {
      const s = live.get(g.sessionId);
      if (s) out.set(suggestionKey(g.id), { nodeId: s.nodeId, sessionId: s.id, kind: 'suggestion' });
    }
    for (const t of this.hub.db.tasks.list({ active: true, limit: 200 })) {
      if (t.status === 'suspended' && this.hub.reported.has(t.nodeId)) out.set(taskKey(t.id), { nodeId: t.nodeId, sessionId: null, kind: 'task' });
    }
    return out;
  }

  /** Sessions change many times a second (their previews): look again only when what they ask, or who is linked, changed. */
  private readonly onChanged = (): void => this.safely(() => {
    const seen = JSON.stringify([[...this.hub.reported], [...this.hub.sessions.values()].map((s) => [s.id, sessionAsk(s)]).filter(([, ask]) => ask)]);
    if (seen === this.lastSeen) return;
    this.lastSeen = seen;
    this.lookNow();
  });

  private readonly onEvent = (e: FleetEvent): void => this.safely(() => {
    if (unaskedAct(e)) this.book.add('acts', 1, this.now());
    if (e.kind === 'audit.suggest' || e.kind === 'task.suspended') this.lookNow();
    if (e.actor === 'human') this.answered(e);
  });

  /** The owner answered: the question counts now, if it had not yet. */
  private answered(e: FleetEvent): void {
    for (const [key, w] of this.waiting) {
      const mine = e.kind === 'audit.suggestion.accept' || e.kind === 'audit.suggestion.dismiss' ? key === suggestionKey(e.data.suggestion)
        : e.kind === 'audit.task.confirm' ? key === taskKey(e.data.task)
          : w.sessionId === e.sessionId && w.kind === ANSWERED[e.kind];
      if (mine) this.count(key, w);
    }
  }

  /** Counting never breaks what it counts: it runs inside the hub's own events. */
  private safely(fn: () => void): void {
    try { fn(); } catch (e) { console.error('[fleet-hub] the measure could not count:', e instanceof Error ? e.message : e); }
  }
}
