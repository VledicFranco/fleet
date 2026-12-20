// Counts the cards asked of the owner and the acts done without asking, from what the hub already knows: its sessions,
// suggestions, tasks and events (docs/spec.md «The measure»). A card counts once, when it has waited GRACE_MS for the
// owner, or at once when the owner answers it sooner; one that Lysica, a rotation or Claude Code settles before that was
// never the owner's. The owner's answer is a record of it, or their keystrokes in that session's terminal just before the
// question ended: that a session counts as the owner's for a while (humanIsActive) says nothing of this question. The questions already counted and still open are kept on the hub's file as hashes, so a restart or
// a release does not count them again; a question is judged only while its computer is linked and has reported, which
// also keeps a hub that does not serve yet (a canary) or no longer does (standby) from counting.
import { createHash } from 'node:crypto';
import type { Actor, FleetEvent, SessionInfo } from '@fleet/protocol';
import { RECALL_DAYS, type Hub } from '../fleet/index.ts';
import { ANSWERED, sessionAsk, unaskedAct } from '../rules/index.ts';
import type { FeatureState } from '../store/index.ts';
import { MeasureBook } from './book.ts';

const GRACE_MS = 30_000;
const TICK_MS = 5_000;
/** How long a folder question that ended waits for the record of the owner's trust, which comes after it. */
const LATE_MS = 10_000;
/** A question that ends this soon after the owner typed in its session was answered by that. */
const TYPED_MS = 10_000;

export interface MeasureWatchOptions { graceMs?: number; tickMs?: number; now?: () => number }

interface Ask { nodeId: string; sessionId: string | null; kind: string }
/** A question not counted yet: since when it waits, when the owner last typed at it, and when it ended, if they did. */
interface Waiting extends Ask { since: number; typed: number | null; ended: number | null }

/** Opaque and short: what was asked is never written to the file. */
const hash = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
const suggestionKey = (id: unknown) => hash('suggestion', String(id));
const taskKey = (id: unknown) => hash('task', String(id));
/** What the owner can answer by typing in the session (a limit passes by itself, a suggestion is not in the terminal). */
const TYPEABLE = new Set(['permission', 'trust', 'gate']);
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
    this.hub.bus.on('typed', this.onTyped);
    this.hub.bus.on('acted', this.onActed);
    this.timer = setInterval(() => this.look(), this.o.tickMs ?? TICK_MS);
    this.timer.unref();
    this.look();
  }

  stop(): void {
    this.hub.bus.off('event', this.onEvent);
    this.hub.bus.off('changed', this.onChanged);
    this.hub.bus.off('typed', this.onTyped);
    this.hub.bus.off('acted', this.onActed);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One look at what waits for the owner: new questions start waiting, old ones count or end. */
  look(): void { this.safely(() => this.lookNow()); }

  private lookNow(): void {
    if (this.hub.handingOver) return;
    const now = this.now();
    this.book.open(now);
    const { open, pending } = this.asks();
    const counted = this.counted.all();
    for (const [key, nodeId] of counted) if (!open.has(key) && !pending.has(key) && (this.hub.reported.has(nodeId) || this.gone(nodeId, now))) this.counted.delete(key);
    for (const [key, ask] of open) {
      if (counted.has(key)) continue;
      const w = this.waiting.get(key);
      if (!w || w.ended !== null) this.waiting.set(key, { ...ask, since: now, typed: null, ended: null });
      else if (now - w.since >= this.grace) this.count(key, w);
    }
    for (const [key, w] of this.waiting) {
      if (open.has(key)) continue;
      if (w.ended === null) {
        // Its computer went away: the question did not end, and starts waiting again when it is back.
        if (!this.hub.reported.has(w.nodeId)) this.waiting.delete(key);
        // Answered in the session's own terminal: no record says so, but the owner was typing there.
        else if (w.typed !== null && now - w.typed < TYPED_MS) this.count(key, w);
        else w.ended = now;
      } else if (now - w.ended >= LATE_MS) this.waiting.delete(key);
    }
  }

  /** A computer that will not report any more: unknown, or away for longer than the hub remembers its sessions. */
  private gone(nodeId: string, now: number): boolean {
    const n = this.hub.nodes.get(nodeId);
    return !n || (!n.online && now - Date.parse(n.lastSeen) > RECALL_DAYS * 86_400_000);
  }

  private count(key: string, ask: Pick<Ask, 'nodeId'>): void {
    this.waiting.delete(key);
    this.counted.set(key, ask.nodeId);
    this.book.add('cards', 1, this.now());
  }

  /**
   * Everything that asks the owner now, on computers that are linked and have reported; and every suggestion not settled,
   * as one whose session exited asks nobody but is the same one when the session is started again.
   */
  private asks(): { open: Map<string, Ask>; pending: Set<string> } {
    const out = new Map<string, Ask>();
    const pending = new Set<string>();
    const live = new Map<string, SessionInfo>();
    for (const s of this.hub.sessions.values()) {
      if (s.state === 'exited' || !this.hub.reported.has(s.nodeId)) continue;
      live.set(s.id, s);
      const ask = sessionAsk(s);
      if (ask) out.set(hash('session', s.id, ask.kind, ask.about), { nodeId: s.nodeId, sessionId: s.id, kind: ask.kind });
    }
    for (const g of this.hub.db.pendingSuggestions()) {
      pending.add(suggestionKey(g.id));
      const s = live.get(g.sessionId);
      if (s) out.set(suggestionKey(g.id), { nodeId: s.nodeId, sessionId: s.id, kind: 'suggestion' });
    }
    for (const t of this.hub.db.tasks.list({ active: true, limit: 200 })) {
      if (t.status === 'suspended' && this.hub.reported.has(t.nodeId)) out.set(taskKey(t.id), { nodeId: t.nodeId, sessionId: null, kind: 'task' });
    }
    return { open: out, pending };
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
    if (e.actor !== 'human') return;
    if (e.sessionId && (e.kind === 'audit.keys' || e.kind === 'audit.interrupt')) this.typedIn(e.sessionId);
    this.answered(e);
  });

  /** A computer did what Lysica asked of it (HER_REQUESTS; the rest are counted from their record). */
  private readonly onActed = (actor: Actor): void => this.safely(() => { if (actor === 'supervisor') this.book.add('acts', 1, this.now()); });

  private readonly onTyped = (sessionId: string): void => this.safely(() => this.typedIn(sessionId));

  /** The owner typed in a session: at what it asks now, if it asks something keys can answer. */
  private typedIn(sessionId: string): void {
    for (const w of this.waiting.values()) if (w.sessionId === sessionId && w.ended === null && TYPEABLE.has(w.kind)) w.typed = this.now();
  }

  /** The owner answered: the one question it answers counts now, if it had not yet. */
  private answered(e: FleetEvent): void {
    const id = e.kind === 'audit.suggestion.accept' || e.kind === 'audit.suggestion.dismiss' ? suggestionKey(e.data.suggestion)
      : e.kind === 'audit.task.confirm' ? taskKey(e.data.task) : null;
    if (id !== null) {
      // Answered by its id, also one this watch had not seen yet.
      const nodeId = e.nodeId ?? this.hub.sessions.get(e.sessionId ?? '')?.nodeId ?? '';
      if (this.counted.get(id) === null) this.count(id, { nodeId });
      return;
    }
    const kind = ANSWERED[e.kind];
    if (!kind) return;
    const its = [...this.waiting].filter(([, w]) => w.sessionId === e.sessionId && w.kind === kind);
    // The one open now; only a trust is recorded after its question ended, and then it is the last one that did.
    const hit = its.find(([, w]) => w.ended === null) ?? (kind === 'trust' ? its.at(-1) : undefined);
    if (hit) this.count(...hit);
  }

  /** Counting never breaks what it counts: it runs inside the hub's own events. */
  private safely(fn: () => void): void {
    try { fn(); } catch (e) { console.error('[fleet-hub] the measure could not count:', e instanceof Error ? e.message : e); }
  }
}
