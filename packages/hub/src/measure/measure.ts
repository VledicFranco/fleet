// Keeps the owner's weeks (H-12) in the hub's file (ADR-016): the stretches each page reports, by day, and the counts, by week.
// During a release two hubs count, each what it hears, and every change is one transaction on that file. In memory is only
// which answers are under way. Nothing here ever throws into who made an event.
import { keysCanAnswer, LookReport, type FleetEvent, type Measured, type MeasuredWeek, type SessionInfo } from '@fleet/protocol';
import { z } from '@fleet/plugin-kit';
import { addDays, dayIn } from '../days.ts';
import { HttpError } from '../errors.ts';
import { onOutcome, type Hub } from '../fleet/index.ts';
import type { Db } from '../store/index.ts';
import { Answers } from './answers.ts';
import { isAct, isZone, merged, mondayOf, quarters, seconds, TOLD_AFTER, union, type Span } from './rules.ts';

/** What another release adds to a record is written back with it. A week from before `uncarded` was counted has no act known to be one. */
const Counts = z.looseObject({ asked: z.number(), answered: z.number(), acts: z.number(), uncarded: z.number().default(0) });
const NONE = { asked: 0, answered: 0, acts: 0, uncarded: 0 };
type Counts = z.infer<typeof Counts>;
type Count = keyof typeof NONE;
/** The stretches looked at in one day, by page, each page's without overlap. A list, by page. */
const Day = z.array(z.tuple([z.string(), z.array(z.tuple([z.number(), z.number()]))]));
/** The questions a session put to the owner since it last went on, by when each was asked, with the week it counts in. `hers`: the last answer that went through was the supervisor's. */
const Questions = z.array(z.looseObject({ at: z.string(), week: z.string(), hers: z.boolean().optional() }));

/** A page can be out of the hub's reach for long; what it says of before that, or of a time to come, is a clock that is wrong. */
const OLDEST_MS = 60 * 86_400_000, AHEAD_MS = 5 * 60_000;
/** What can answer a question of Claude Code's: the last of these to go through is who answered, unless the owner typed there since. */
const ANSWERS: ReadonlySet<string> = new Set(['audit.answer', 'audit.keys', 'audit.interrupt']);

const zonesOf = (db: Pick<Db, 'state'>) => db.state('measure.zone', (v) => z.string().refine(isZone).parse(v));
/** Where the owner is, as their page last said (`looked`); null until it did. */
export const pageZone = (db: Pick<Db, 'state'>): string | null => zonesOf(db).get('owner');

export class Measure {
  /** Answers under way, by their record: to which session. How one ended can come after the session went on. */
  private readonly trying = new Map<FleetEvent, string>();
  private readonly answers: Answers;
  private serving = false;

  private readonly now: () => number;

  /** `waits`: whether a card's asker has still to hear its answer; without decision cards none has. */
  constructor(private readonly hub: Pick<Hub, 'db' | 'bus' | 'sessions'>, o: { now?: () => number; waits?: (card: string) => boolean } = {}) {
    this.now = o.now ?? Date.now;
    this.answers = new Answers(hub, o.waits ?? (() => false));
  }

  private get days() { return this.hub.db.state('measure.days', (v) => Day.parse(v)); }
  private get weeks() { return this.hub.db.state('measure.weeks', (v) => Counts.parse(v)); }
  private get questions() { return this.hub.db.state('measure.questions', (v) => Questions.parse(v)); }

  private get zone(): string { return pageZone(this.hub.db) ?? 'UTC'; }
  private get week(): string { return mondayOf(dayIn(this.zone)(this.now())); }

  // ================================================================== what is heard
  private readonly heard = (e: FleetEvent): void => this.safely(() => {
    this.answers.hear(e);
    if (e.kind === 'audit.card.create') this.count(this.week, 'asked');
    if (e.kind === 'audit.card.answer') this.count(this.week, 'answered');
    // Whether to trust a folder is a question of Claude Code's too. Fleet answers some itself, so it counts when the owner did.
    if (e.kind === 'audit.trust' && e.actor === 'human') { this.count(this.week, 'asked'); this.count(this.week, 'answered'); this.held(e.sessionId); }
    // As it is written down: an answer that comes while it runs did not lead to it.
    const uncarded = isAct(e) && !this.answers.any();
    if (!TOLD_AFTER.has(e.kind)) { if (isAct(e)) this.acted(uncarded); return; }
    const s = ANSWERS.has(e.kind) && e.sessionId ? this.hub.sessions.get(e.sessionId) : undefined, at = s ? asks(s) : null;
    if (s && at !== null) this.trying.set(e, s.id);
    onOutcome(e, (done) => this.ended(e, done, at, uncarded));
  });
  /** What was written down before it ran did, or did not. */
  private ended(e: FleetEvent, done: boolean, at: string | null, uncarded: boolean): void {
    const id = this.trying.get(e);
    this.trying.delete(e);
    if (done) this.safely(() => { if (isAct(e)) this.acted(uncarded); });
    if (id === undefined || at === null) return;
    if (done) this.safely(() => this.answered(id, at, e.actor === 'supervisor'));
    if (this.serving) this.changed();
  }
  /** The owner's keys in a terminal: with them the question there is theirs again, whatever she answered before. */
  private readonly typed = (id: string, data: string): void => this.safely(() => {
    const s = this.hub.sessions.get(id), at = s ? asks(s) : null;
    if (at !== null && keysCanAnswer(data)) this.answered(id, at, false);
  });
  private readonly changed = (): void => this.safely(() => this.follow());

  /** Counts what this hub hears, also what it still ends once another has the port. */
  start(): void { this.hub.bus.on('event', this.heard).on('typed', this.typed); }
  stop(): void { this.hub.bus.off('event', this.heard).off('typed', this.typed); }
  /** What sessions ask is read from the registry, which only the hub that has the port keeps up. */
  serve(): void { this.standby(); this.serving = true; this.hub.bus.on('changed', this.changed); }
  standby(): void { this.serving = false; this.hub.bus.off('changed', this.changed); }

  private safely(what: () => void): void {
    try { what(); } catch (e) { console.error('[fleet-hub] the owner\'s week missed a count:', e instanceof Error ? e.message : e); }
  }

  /** `by` more of it; one transaction, or part of the one it is called in. */
  private count(week: string, what: Count, by = 1, whole = true): void {
    if (whole) { this.hub.db.atomic(() => this.count(week, what, by, false)); return; }
    const was: Counts = this.weeks.get(week) ?? NONE;
    this.weeks.set(week, { ...was, [what]: Math.max(0, was[what] + by) });
  }

  private acted(uncarded: boolean): void {
    const week = this.week;
    this.hub.db.atomic(() => { this.count(week, 'acts', 1, false); if (uncarded) this.count(week, 'uncarded', 1, false); });
  }

  // ================================================================== Claude Code's questions
  /** Compares what every session asks with what was counted: after a restart, or a computer's return, the same question is the same. */
  private follow(): void {
    const { db, sessions } = this.hub;
    const counted = this.questions.all(), open = new Set(this.trying.values());
    for (const s of sessions.values()) {
      const was = counted.get(s.id), at = asks(s);
      if (at === null ? was && !open.has(s.id) : !was?.some((q) => q.at === at)) db.atomic(() => (at === null ? this.over(s.id, s.state) : this.asked(s.id, at)));
    }
    for (const id of counted.keys()) if (!sessions.has(id) && !open.has(id)) db.atomic(() => this.over(id, 'exited'));
  }

  private asked(id: string, at: string): void {
    const week = this.week;
    this.questions.set(id, [...(this.questions.get(id) ?? []), { at, week }]);
    this.count(week, 'asked', 1, false);
    this.held(id);
  }

  /** A question in the supervisor's own session: what she does after it is not without a card. */
  private held(id: string | null | undefined): void {
    if (id && this.hub.sessions.get(id)?.role === 'supervisor') this.answers.asked(id);
  }

  /** Nobody but the owner and the supervisor answers. One she answered did not need the owner: it is taken back. */
  private over(id: string, state: SessionInfo['state']): void {
    for (const q of this.questions.get(id) ?? []) {
      if (q.hers) this.count(q.week, 'asked', -1, false);
      else if (state === 'busy' || state === 'idle') {
        this.count(this.week, 'answered', 1, false);
        this.held(id); // again: another turn can have ended while it was open; idle, her own had stopped beside it, and an agent of hers goes on
      }
    }
    this.questions.delete(id);
  }

  private answered(id: string, at: string, hers: boolean): void {
    this.questions.update(id, (all) => (all?.some((q) => q.at === at && (q.hers ?? false) !== hers) ? all.map((q) => (q.at === at ? { ...q, hers } : q)) : all));
  }

  // ================================================================== the pages
  /** Takes what a page says was looked at. Said twice, or by two pages at once, a moment counts once. */
  looked(input: unknown): void {
    const said = LookReport.safeParse(input);
    if (!said.success || !isZone(said.data.zone)) throw new HttpError(400, 'a report is {zone, looked: [{page, from, to}]}: a time zone, and stretches of at most an hour in ms');
    const { zone, looked } = said.data, now = this.now(), dayOf = dayIn(zone);
    const byDay = new Map<string, Map<string, Span[]>>();
    for (const [page, spans] of merged(looked, [now - OLDEST_MS, now + AHEAD_MS])) {
      for (const span of spans.flatMap(quarters)) {
        const day = dayOf(span[0]), pages = byDay.get(day) ?? new Map<string, Span[]>(), of = pages.get(page);
        if (of) of.push(span); else pages.set(page, [span]);
        byDay.set(day, pages);
      }
    }
    this.hub.db.atomic(() => {
      if (zone !== pageZone(this.hub.db)) zonesOf(this.hub.db).set('owner', zone);
      for (const [day, said] of byDay) {
        const pages = new Map(this.days.get(day));
        for (const [page, spans] of said) pages.set(page, union([...(pages.get(page) ?? []), ...spans]));
        this.days.set(day, [...pages]);
      }
    });
  }

  // ================================================================== reading
  read(): Measured {
    const monday = this.week;
    return { week: this.measured(monday), before: this.measured(addDays(monday, -7)) };
  }

  private measured(from: string): MeasuredWeek {
    const { asked, answered, acts, uncarded } = this.weeks.get(from) ?? NONE;
    const pages = new Map<string, Span[]>();
    for (let i = 0; i < 7; i++) for (const [page, spans] of this.days.get(addDays(from, i)) ?? []) pages.set(page, [...(pages.get(page) ?? []), ...spans]);
    return { from, seconds: seconds([...pages.values()].flat()), pages: Object.fromEntries([...pages].map(([page, spans]) => [page, seconds(spans)])), asked, answered, acts, uncarded };
  }
}

/** When what it asks now was first seen asked, or null: it asks nothing. A dialog read before its hook came has two times and is one. A node of an older release says no time: '' for all it asks until it goes on. */
const asks = (s: SessionInfo): string | null => (s.state === 'awaiting-permission' && s.role !== 'probe' ? s.pendingPermission?.seenAt ?? s.pendingPermission?.at ?? '' : null);
