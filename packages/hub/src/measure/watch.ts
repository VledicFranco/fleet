// Counts the cards asked of the owner and the acts done without asking, from what the hub already knows: its sessions,
// suggestions, tasks and events (docs/spec.md «The measure»). A card counts once, when it has waited GRACE_MS for the
// owner, or at once when the owner answers it sooner; one that Lysica, a rotation or Claude Code settles before that was
// never the owner's. The owner's answer is a record of it, or an answering key typed in that session's terminal: that a
// session counts as the owner's for a while (humanIsActive) says nothing of this question. A permission stays on record
// as asked while the command it allowed runs, so an answer is taken when it is given, not when the question ends. And it
// leaves the record for a moment, then comes back in other words, when a subagent finishes a tool meanwhile: it is a new
// question only when Claude Code says it asks (the PermissionRequest hook) or after BACK_MS without one. The questions already counted and still open are kept on the hub's file as hashes, so a restart or
// a release does not count them again; a question is judged only while its computer is linked and has reported, which
// also keeps a hub that does not serve yet (a canary) or no longer does (standby) from counting.
import { createHash } from 'node:crypto';
import { keysToData, type Actor, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { RECALL_DAYS, type Hub } from '../fleet/index.ts';
import { ANSWERED, answersByKey, HER_REQUESTS, sessionAsk, unaskedAct } from '../rules/index.ts';
import type { FeatureState } from '../store/index.ts';
import { MeasureBook } from './book.ts';

const GRACE_MS = 30_000;
const TICK_MS = 5_000;
/** A question gone for less than this and back was never gone (a node reads it off the screen again within a second). */
const BACK_MS = 3_000;
/** How long a folder question that ended waits for the record of the owner's trust, which comes after it. */
const LATE_MS = 10_000;

export interface MeasureWatchOptions { graceMs?: number; tickMs?: number; now?: () => number }

interface Ask { nodeId: string; sessionId: string | null; kind: string }
/** A question not counted yet: since when it waits, whether Lysica answered it, and when it ended, if it did. */
interface Waiting extends Ask { since: number; hers: boolean; ended: number | null }

/** Opaque and short: what was asked is never written to the file. */
const hash = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
const sessionKey = (sessionId: string, kind: string) => hash('session', sessionId, kind);
const suggestionKey = (id: unknown) => hash('suggestion', String(id));
const taskKey = (id: unknown) => hash('task', String(id));
/** What the owner can answer by typing in the session (a limit passes by itself, a suggestion is not in the terminal). */
const TYPEABLE = new Set(['permission', 'trust', 'gate']);
const isString = (v: unknown): string => { if (typeof v !== 'string') throw new Error('not a node id'); return v; };

export class MeasureWatch {
  readonly book: MeasureBook;
  /** The questions settled (counted, or answered by Lysica) and still open: hash → its computer. */
  private readonly counted: FeatureState<string>;
  /** When a settled question was last seen to be gone. */
  private readonly left = new Map<string, number>();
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
    const settled = new Set<string>();
    for (const [key, nodeId] of this.counted.all()) {
      const left = this.left.get(key);
      if (left !== undefined ? now - left >= BACK_MS : this.gone(nodeId, now)) this.unsettle(key);
      else {
        settled.add(key);
        if (open.has(key) || pending.has(key)) this.left.delete(key);
        else if (left === undefined && this.hub.reported.has(nodeId)) this.left.set(key, now);
      }
    }
    for (const [key, ask] of open) {
      const w = this.waiting.get(key);
      if (w && w.ended !== null && now - w.ended < BACK_MS) w.ended = null;
      if (settled.has(key)) continue;
      if (!w || w.ended !== null) this.waiting.set(key, { ...ask, since: now, hers: false, ended: null });
      else if (now - w.since >= this.grace) this.count(key, w);
    }
    for (const [key, w] of this.waiting) {
      if (open.has(key)) continue;
      if (w.ended === null) {
        // Its computer went away: the question did not end, and starts waiting again when it is back.
        if (!this.hub.reported.has(w.nodeId)) this.waiting.delete(key);
        else w.ended = now;
      } else if (now - w.ended >= LATE_MS) this.waiting.delete(key);
    }
  }

  /**
   * A computer away for longer than the hub remembers its sessions. Read from the file, where the hub it is linked to keeps
   * it: during a release that may be the other one.
   */
  private gone(nodeId: string, now: number): boolean {
    const n = this.hub.db.nodes().find((x) => x.id === nodeId);
    return n !== undefined && now - Date.parse(n.lastSeen) > RECALL_DAYS * 86_400_000;
  }

  private unsettle(key: string): void {
    this.counted.delete(key);
    this.left.delete(key);
  }

  private count(key: string, ask: Pick<Ask, 'nodeId'>): void {
    this.waiting.delete(key);
    if (ask.nodeId) this.counted.set(key, ask.nodeId);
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
      const kind = sessionAsk(s);
      if (kind) out.set(sessionKey(s.id, kind), { nodeId: s.nodeId, sessionId: s.id, kind });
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
    if (e.kind === 'hook.PermissionRequest' && e.sessionId) {
      // A new question, also when the one before it has not been seen to end.
      const key = sessionKey(e.sessionId, 'permission');
      this.unsettle(key);
      this.waiting.delete(key);
      this.lookNow();
    }
    if (e.kind === 'audit.suggest' || e.kind === 'task.suspended') this.lookNow();
    if (e.actor !== 'human') return;
    // Keys sent as raw data are recorded as '[raw]', without saying which.
    const keys = e.kind === 'audit.interrupt' || (e.kind === 'audit.keys' && (!Array.isArray(e.data.keys) || answersByKey(keysToData(e.data.keys.map(String)))));
    if (keys) this.typedIn(e.sessionId);
    this.answered(e);
  });

  /** A computer did what Lysica asked of it: an act (the rest of them are counted from their record), and maybe her answer. */
  private readonly onActed = (actor: Actor, action: string, sessionId: string, keys?: string): void => this.safely(() => {
    if (actor !== 'supervisor') return;
    if ((HER_REQUESTS as readonly string[]).includes(action)) this.book.add('acts', 1, this.now());
    // Settled without a card, unless the owner answers it after all (hers did not take). Only a permission stays on record
    // once answered; and a handoff can end minutes later, when the session may ask something else.
    if (action === 'handoff' || (keys !== undefined && !answersByKey(keys))) return;
    for (const [key, w] of this.typeable(sessionId)) if (w.kind === 'permission') { w.hers = true; this.counted.set(key, w.nodeId); }
  });

  private readonly onTyped = (sessionId: string, data: string): void => this.safely(() => { if (answersByKey(data)) this.typedIn(sessionId); });

  /** The owner typed an answer in a session: what it asks counts now. After Lysica's own answer, keys are about the work. */
  private typedIn(sessionId: string | null | undefined): void {
    for (const [key, w] of this.typeable(sessionId)) if (!w.hers) this.count(key, w);
  }

  /** What a session asks now that keys can answer, not counted yet. */
  private typeable(sessionId: string | null | undefined): Array<[string, Waiting]> {
    return [...this.waiting].filter(([, w]) => w.sessionId === sessionId && w.ended === null && TYPEABLE.has(w.kind));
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
