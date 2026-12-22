// Keeps the owner's weeks (H-12) in the hub's file (ADR-016): the stretches each page reports, by day, and the counts, by week.
// It holds nothing in memory: during a release two hubs count, each what it hears, and every change is one transaction on
// that file. Nothing here ever throws into who made an event.
import { LookReport, type FleetEvent, type Measured, type MeasuredWeek, type SessionInfo } from '@fleet/protocol';
import { z } from '@fleet/plugin-kit';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { addDays, dayIn, doneAlone, isZone, mondayOf, quarters, seconds, union, type Span } from './rules.ts';

/** What another release adds to a record is written back with it. */
const Counts = z.looseObject({ asked: z.number(), answered: z.number(), alone: z.number() });
type Counts = z.infer<typeof Counts>;
type Count = 'asked' | 'answered' | 'alone';
/** The stretches looked at in one day, by page, each page's without overlap. A list, as a page's name can be any word. */
const Day = z.array(z.tuple([z.string(), z.array(z.tuple([z.number(), z.number()]))]));
/** The questions a session put to the owner since it last went on, by when each was asked, with the week it counts in. `hers`: the supervisor answered it. */
const Questions = z.array(z.looseObject({ at: z.string(), week: z.string(), hers: z.boolean().optional() }));
type Questions = z.infer<typeof Questions>;

/** A page can be out of the hub's reach for long; what it says of before that, or of a time to come, is a clock that is wrong. */
const OLDEST_MS = 60 * 86_400_000, AHEAD_MS = 5 * 60_000;
/** What can answer a question of Claude Code's: the last one to do any of these is who answered. */
const ANSWERS: ReadonlySet<string> = new Set(['audit.answer', 'audit.keys', 'audit.interrupt']);

export class Measure {
  constructor(private readonly hub: Pick<Hub, 'db' | 'bus' | 'sessions'>, private readonly now: () => number = Date.now) {}

  private get days() { return this.hub.db.state('measure.days', (v) => Day.parse(v)); }
  private get weeks() { return this.hub.db.state('measure.weeks', (v) => Counts.parse(v)); }
  private get questions() { return this.hub.db.state('measure.questions', (v) => Questions.parse(v)); }
  private get zones() { return this.hub.db.state('measure.zone', (v) => z.string().refine(isZone).parse(v)); }

  /** Where the owner is, as their page last said; until it did, UTC. */
  private get zone(): string { return this.zones.get('owner') ?? 'UTC'; }
  private get week(): string { return mondayOf(dayIn(this.zone)(this.now())); }

  // ================================================================== what is heard
  private readonly heard = (e: FleetEvent): void => this.safely(() => {
    if (e.kind === 'audit.card.create') this.count(this.week, 'asked');
    if (e.kind === 'audit.card.answer') this.count(this.week, 'answered');
    // Whether to trust a folder is a question of Claude Code's too. Fleet answers some itself, so it counts when the owner did.
    if (e.kind === 'audit.trust' && e.actor === 'human') { this.count(this.week, 'asked'); this.count(this.week, 'answered'); }
    if (doneAlone(e)) this.count(this.week, 'alone');
    if (e.sessionId && ANSWERS.has(e.kind)) this.answering(e.sessionId, e.actor === 'supervisor');
  });
  private readonly changed = (): void => this.safely(() => this.follow());

  /** Counts what this hub hears, also what it still ends once another has the port. */
  start(): void { this.hub.bus.on('event', this.heard); }
  stop(): void { this.hub.bus.off('event', this.heard); }
  /** What sessions ask is read from the registry, which only the hub that has the port keeps up. */
  serve(): void { this.standby(); this.hub.bus.on('changed', this.changed); }
  standby(): void { this.hub.bus.off('changed', this.changed); }

  private safely(what: () => void): void {
    try { what(); } catch (e) { console.error('[fleet-hub] the owner\'s week missed a count:', e instanceof Error ? e.message : e); }
  }

  /** `by` more of it; one transaction, or part of the one it is called in. */
  private count(week: string, what: Count, by = 1, whole = true): void {
    if (whole) { this.hub.db.atomic(() => this.count(week, what, by, false)); return; }
    const was: Counts = this.weeks.get(week) ?? { asked: 0, answered: 0, alone: 0 };
    this.weeks.set(week, { ...was, [what]: Math.max(0, was[what] + by) });
  }

  // ================================================================== Claude Code's questions
  /** Compares what every session asks with what was counted: after a restart, or a computer's return, the same question is the same. */
  private follow(): void {
    const { db, sessions } = this.hub;
    const counted = this.questions.all();
    for (const s of sessions.values()) {
      const was = counted.get(s.id), at = asks(s);
      if (at === null ? was : !was?.some((q) => q.at === at)) db.atomic(() => (at === null ? this.over(s.id, s.state) : this.asked(s.id, at)));
    }
    for (const id of counted.keys()) if (!sessions.has(id)) db.atomic(() => this.over(id, 'exited'));
  }

  private asked(id: string, at: string): void {
    const week = this.week;
    this.questions.set(id, [...(this.questions.get(id) ?? []), { at, week }]);
    this.count(week, 'asked', 1, false);
  }

  /** Nobody but the owner and the supervisor answers. One she answered did not need the owner: it is taken back. */
  private over(id: string, state: SessionInfo['state']): void {
    for (const q of this.questions.get(id) ?? []) {
      if (q.hers) this.count(q.week, 'asked', -1, false);
      else if (state === 'busy' || state === 'idle') this.count(this.week, 'answered', 1, false);
    }
    this.questions.delete(id);
  }

  private answering(id: string, hers: boolean): void {
    const s = this.hub.sessions.get(id), at = s ? asks(s) : null;
    if (at !== null) this.questions.update(id, (all) => all && all.map((q) => (q.at === at ? { ...q, hers } : q)));
  }

  // ================================================================== the pages
  /** Takes what a page says was looked at. Said twice, or by two pages at once, a moment counts once. */
  looked(input: unknown): void {
    const said = LookReport.safeParse(input);
    if (!said.success || !isZone(said.data.zone)) throw new HttpError(400, 'a report is {zone, looked: [{page, from, to}]}: a time zone, and stretches of at most a day in ms');
    const { zone, looked } = said.data, now = this.now(), dayOf = dayIn(zone);
    const byDay = new Map<string, Array<{ page: string; span: Span }>>();
    for (const { page, from, to } of looked) {
      for (const span of quarters([Math.max(from, now - OLDEST_MS), Math.min(to, now + AHEAD_MS)])) {
        const day = dayOf(span[0]);
        byDay.set(day, [...(byDay.get(day) ?? []), { page, span }]);
      }
    }
    this.hub.db.atomic(() => {
      if (zone !== this.zones.get('owner')) this.zones.set('owner', zone);
      for (const [day, said] of byDay) {
        const pages = new Map(this.days.get(day));
        for (const { page, span } of said) pages.set(page, [...(pages.get(page) ?? []), span]);
        this.days.set(day, [...pages].map(([page, spans]) => [page, union(spans)]));
      }
    });
  }

  // ================================================================== reading
  read(): Measured {
    const monday = this.week;
    return { week: this.measured(monday), before: this.measured(addDays(monday, -7)) };
  }

  private measured(from: string): MeasuredWeek {
    const { asked, answered, alone } = this.weeks.get(from) ?? { asked: 0, answered: 0, alone: 0 };
    const pages = new Map<string, Span[]>();
    for (let i = 0; i < 7; i++) for (const [page, spans] of this.days.get(addDays(from, i)) ?? []) pages.set(page, [...(pages.get(page) ?? []), ...spans]);
    return { from, seconds: seconds([...pages.values()].flat()), pages: Object.fromEntries([...pages].map(([page, spans]) => [page, seconds(spans)])), asked, answered, alone };
  }
}

/** When what it asks now was asked, or null: it asks nothing. A node of an older release says no time: '' for all it asks until it goes on. */
const asks = (s: SessionInfo): string | null => (s.state === 'awaiting-permission' && s.role !== 'probe' ? s.pendingPermission?.at ?? '' : null);
