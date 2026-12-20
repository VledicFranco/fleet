// Counts the cards asked of the owner and the acts done without asking, from what the hub already knows: its computers,
// sessions, suggestions, tasks and events (docs/spec.md «The measure»). A card counts once, when it has waited GRACE_MS for the
// owner, or at once when the owner answers it sooner; one that Lysica, a rotation or Claude Code settles before that was
// never the owner's. The owner's answer is a record of it, or an answering key typed in that session's terminal: that a
// session counts as the owner's for a while (humanIsActive) says nothing of this question.
//
// A permission needs care, because the session's state says only that one is asked. It stays on record while the command
// it allowed runs, so an answer is taken when it is given. It leaves the record and is back within a second when a
// subagent finishes a tool meanwhile. And several can be asked at once, shown one after the other: Claude Code's
// PermissionRequest hook says how many, and each answer uses one up.
//
// The questions settled and still open are kept on the hub's file as hashes, so a restart or a release does not count
// them again; a question is judged only while its computer is linked and has reported, which also keeps a hub that does
// not serve yet (a canary) or no longer does (standby) from counting.
import { createHash } from 'node:crypto';
import { keysToData, type Actor, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { RECALL_DAYS, type Hub } from '../fleet/index.ts';
import { ANSWERED, answersByKey, HER_REQUESTS, mayEndQueue, sessionAsk, unaskedAct } from '../rules/index.ts';
import type { FeatureState } from '../store/index.ts';
import { MeasureBook } from './book.ts';

const GRACE_MS = 30_000;
const TICK_MS = 5_000;
/** A question gone for less than this and back, with no answer, was never gone (a node reads it off the screen again). */
const BACK_MS = 3_000;
/** How long a folder question that ended waits for the record of the owner's trust, which comes after it. */
const LATE_MS = 10_000;

export interface MeasureWatchOptions { graceMs?: number; tickMs?: number; now?: () => number }

interface Ask { nodeId: string; sessionId: string | null; kind: string }
/**
 * A question. `settled`: it needs no card any more, because it waited long enough and has one, the owner or Lysica
 * answered it, or a hub before this one settled it. `carded`: it has its card (or may have: a hub before this one knew).
 * `asked`: the permissions requested and not answered, this one included. `left`: since when nothing asks it any more.
 */
interface Question extends Ask { since: number; settled: 'waited' | 'owner' | 'hers' | 'before' | null; carded: boolean; asked: number; left: number | null }

/** Opaque and short: what was asked is never written to the file. */
const hash = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
const sessionKey = (sessionId: string, kind: string) => hash('session', sessionId, kind);
const suggestionKey = (id: unknown) => hash('suggestion', String(id));
const taskKey = (id: unknown) => hash('task', String(id));
const computerKey = (nodeId: string) => hash('computer', nodeId);
/** What the owner can answer by typing in the session (a limit passes by itself, a suggestion is not in the terminal). */
const TYPEABLE = ['permission', 'trust', 'gate'];
const isString = (v: unknown): string => { if (typeof v !== 'string') throw new Error('not a node id'); return v; };

export class MeasureWatch {
  readonly book: MeasureBook;
  /** The questions settled and still open: hash → its computer. */
  private readonly kept: FeatureState<string>;
  private readonly questions = new Map<string, Question>();
  private timer: NodeJS.Timeout | null = null;
  private lastSeen = '';
  private readonly grace: number;
  private readonly now: () => number;

  constructor(private readonly hub: Hub, private readonly o: MeasureWatchOptions = {}) {
    this.book = new MeasureBook(hub.db);
    this.kept = hub.db.state('measure.cards', isString);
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

  // ================================================================== what is asked now
  /** One look at what waits for the owner: new questions start waiting, old ones count or end. */
  look(): void { this.safely(() => this.lookNow()); }

  private lookNow(): void {
    // Should this hub serve again (a rollback), what the other one settled meanwhile is on the file.
    if (this.hub.handingOver) { this.questions.clear(); return; }
    const now = this.now();
    this.book.open(now);
    const { open, pending } = this.asks();
    for (const [key, nodeId] of this.kept.all()) {
      if (this.questions.has(key) || open.has(key) || pending.has(key)) continue;
      if (this.hub.reported.has(nodeId) || this.gone(nodeId, now)) this.kept.delete(key);
    }
    for (const [key, ask] of open) {
      const q = this.current(key) ?? this.begin(key, ask, this.kept.get(key) === null ? null : 'before');
      q.left = null;
      if (!q.settled && now - q.since >= this.grace) this.card(key, q, 'waited');
    }
    for (const [key, q] of this.questions) {
      if (open.has(key)) continue;
      if (pending.has(key) && q.settled) q.left = null;
      else if (pending.has(key)) this.end(key);
      // Its computer went away: the question did not end. One not settled starts waiting again when it is back.
      else if (!this.hub.reported.has(q.nodeId)) { q.left = null; if (!q.settled || this.gone(q.nodeId, now)) this.end(key); }
      else if (q.left === null) q.left = now;
      else if (now - q.left >= (q.kind === 'trust' && !q.settled ? LATE_MS : BACK_MS)) this.end(key);
    }
  }

  /** The question under `key` that is still the one asked: one that left is, if it is back soon and nobody answered it. */
  private current(key: string): Question | undefined {
    const q = this.questions.get(key);
    if (!q || q.left === null || (this.now() - q.left < BACK_MS && q.settled !== 'owner' && q.settled !== 'hers')) return q;
    this.end(key);
    return undefined;
  }

  private begin(key: string, ask: Ask, settled: Question['settled'] = null, asked = 0): Question {
    const q: Question = { ...ask, since: this.now(), settled, carded: settled !== null, asked, left: null };
    this.questions.set(key, q);
    return q;
  }

  private end(key: string): void {
    this.questions.delete(key);
    this.kept.delete(key);
  }

  private card(key: string, q: Question, settled: 'waited' | 'owner'): void {
    this.settle(key, q, settled);
    if (q.carded) return;
    q.carded = true;
    this.book.add('cards', 1, this.now());
  }

  private settle(key: string, q: Question, settled: Question['settled']): void {
    q.settled = settled;
    this.kept.set(key, q.nodeId);
  }

  /**
   * A computer away for longer than the hub remembers its sessions. Read from the file, where the hub it is linked to keeps
   * it: during a release that may be the other one.
   */
  private gone(nodeId: string, now: number): boolean {
    const n = this.hub.db.nodes().find((x) => x.id === nodeId);
    return n !== undefined && now - Date.parse(n.lastSeen) > RECALL_DAYS * 86_400_000;
  }

  /**
   * Everything that asks the owner now, on computers that are linked and have reported; and every suggestion not settled,
   * as one whose session exited asks nobody but is the same one when the session is started again.
   */
  private asks(): { open: Map<string, Ask>; pending: Set<string> } {
    const open = new Map<string, Ask>();
    const pending = new Set<string>();
    const live = new Map<string, SessionInfo>();
    for (const s of this.hub.sessions.values()) {
      if (s.state === 'exited' || !this.hub.reported.has(s.nodeId)) continue;
      live.set(s.id, s);
      const kind = sessionAsk(s);
      if (kind) open.set(sessionKey(s.id, kind), { nodeId: s.nodeId, sessionId: s.id, kind });
    }
    for (const g of this.hub.db.pendingSuggestions()) {
      pending.add(suggestionKey(g.id));
      const s = live.get(g.sessionId);
      if (s) open.set(suggestionKey(g.id), { nodeId: s.nodeId, sessionId: s.id, kind: 'suggestion' });
    }
    for (const t of this.hub.db.tasks.list({ active: true, limit: 200 })) {
      if (t.status === 'suspended' && this.hub.reported.has(t.nodeId)) open.set(taskKey(t.id), { nodeId: t.nodeId, sessionId: null, kind: 'task' });
    }
    // A computer whose Claude Code is blocked (O-3): no answer settles it here, only the owner at that computer.
    for (const n of this.hub.nodes.values()) {
      if (n.claudeBlocked && this.hub.reported.has(n.id)) open.set(computerKey(n.id), { nodeId: n.id, sessionId: null, kind: 'computer' });
    }
    return { open, pending };
  }

  /** Sessions change many times a second (their previews): look again only when what they ask, or who is linked, changed. */
  private readonly onChanged = (): void => this.safely(() => {
    const seen = JSON.stringify([[...this.hub.reported], [...this.hub.sessions.values()].map((s) => [s.id, sessionAsk(s)]).filter(([, ask]) => ask)]);
    if (seen === this.lastSeen) return;
    this.lastSeen = seen;
    this.lookNow();
  });

  // ================================================================== what happened
  private readonly onEvent = (e: FleetEvent): void => this.safely(() => {
    if (unaskedAct(e)) this.book.add('acts', 1, this.now());
    if (e.kind === 'hook.PermissionRequest' && e.sessionId) this.requested(e.sessionId);
    if (e.kind === 'audit.suggest' || e.kind === 'task.suspended') this.lookNow();
    if (e.actor !== 'human') return;
    // Keys sent as raw data are recorded as '[raw]', without saying which.
    const keys = e.kind === 'audit.interrupt' ? ['esc'] : e.kind === 'audit.keys' && Array.isArray(e.data.keys) ? e.data.keys : null;
    if (e.kind === 'audit.keys' && !keys) this.typedIn(e.sessionId, []);
    else if (keys && answers(keys)) this.typedIn(e.sessionId, keys);
    else this.answered(e);
  });

  /** A computer did what Lysica asked of it: an act (the rest of them are counted from their record), and maybe her answer. */
  private readonly onActed = (actor: Actor, action: string, sessionId: string, keys?: unknown[]): void => this.safely(() => {
    if (actor !== 'supervisor') return;
    if ((HER_REQUESTS as readonly string[]).includes(action)) this.book.add('acts', 1, this.now());
    // Only a permission stays on record once answered; and a handoff can end minutes later, when the session may ask
    // something else.
    if (action === 'handoff' || (keys && !answers(keys))) return;
    const key = sessionKey(sessionId, 'permission');
    const q = this.current(key);
    if (q && q.settled !== 'owner' && q.settled !== 'hers') { this.settle(key, q, 'hers'); this.next(key, q, action === 'interrupt' ? ['esc'] : keys ?? []); }
  });

  private readonly onTyped = (sessionId: string, data: string): void => this.safely(() => { if (answersByKey(data)) this.typedIn(sessionId, [data]); });

  /** Claude Code asks for a permission: a new question, or one more behind a question nobody answered yet. */
  private requested(sessionId: string): void {
    const s = this.hub.sessions.get(sessionId);
    if (!s || (s.role !== 'worker' && s.role !== 'supervisor') || !this.hub.reported.has(s.nodeId)) return;
    const key = sessionKey(sessionId, 'permission');
    let q = this.current(key);
    if (q && q.settled !== null && q.settled !== 'waited') { this.end(key); q = undefined; }
    // It comes before the session's new state, so the question begins here; without that state it ends in a moment.
    q ??= this.begin(key, { nodeId: s.nodeId, sessionId, kind: 'permission' });
    q.asked++;
    this.lookNow();
  }

  /** A permission was answered: if more were requested meanwhile, the next one is on the screen and begins to wait. */
  private next(key: string, q: Question, keys: unknown[]): void {
    if (q.kind !== 'permission' || q.asked <= 1 || keys.some((k) => mayEndQueue(keysToData([String(k)])))) { q.asked = 0; return; }
    this.end(key);
    this.begin(key, q, null, q.asked - 1);
  }

  /** The owner typed an answer in a session: to what it asks now. Once that is answered, keys are about the work. */
  private typedIn(sessionId: string | null | undefined, keys: unknown[]): void {
    if (!sessionId) return;
    for (const kind of TYPEABLE) {
      const key = sessionKey(sessionId, kind);
      const q = this.current(key);
      // A folder or setup question that left is over, and the keys are for what came after; a permission may flicker.
      if (q && q.settled !== 'owner' && q.settled !== 'hers' && (q.left === null || kind === 'permission')) this.byOwner(key, q, keys);
    }
  }

  /** The owner's recorded answer: to the one question it names. */
  private answered(e: FleetEvent): void {
    const id = e.kind === 'audit.suggestion.accept' || e.kind === 'audit.suggestion.dismiss' ? suggestionKey(e.data.suggestion)
      : e.kind === 'audit.task.confirm' ? taskKey(e.data.task) : null;
    if (id !== null) {
      // Answered by its id, also one this watch had not seen yet.
      const ask = { nodeId: e.nodeId ?? this.hub.sessions.get(e.sessionId ?? '')?.nodeId ?? '', sessionId: e.sessionId ?? null, kind: 'other' };
      this.byOwner(id, this.questions.get(id) ?? this.begin(id, ask, this.kept.get(id) === null ? null : 'before'));
      return;
    }
    const kind = ANSWERED[e.kind];
    if (!kind || !e.sessionId) return;
    const key = sessionKey(e.sessionId, kind);
    // A trust is recorded after its question ended.
    const q = kind === 'trust' ? this.questions.get(key) : this.current(key);
    if (q) this.byOwner(key, q, [e.data.choice]);
  }

  /** A card, unless it has one; also when Lysica answered before, as her answer then did not take. */
  private byOwner(key: string, q: Question, keys: unknown[] = []): void {
    this.card(key, q, 'owner');
    this.next(key, q, keys);
  }

  /** Counting never breaks what it counts: it runs inside the hub's own events. */
  private safely(fn: () => void): void {
    try { fn(); } catch (e) { console.error('[fleet-hub] the measure could not count:', e instanceof Error ? e.message : e); }
  }
}

/** Whether any of the keys sent together answers a question (the others may be a highlight moved, or words). */
const answers = (keys: unknown[]): boolean => keys.some((k) => answersByKey(keysToData([String(k)])));
