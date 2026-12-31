// Outside events (E-1, ADR-020): something that happened outside Fleet (a message, a build, a sensor, the time), brought
// by a source and waiting for Lysica to decide what it is worth. Not a FleetEvent (model.ts), which is a line of the log
// of what Fleet itself did. Every text here was written by someone else, whatever brought it: data, shown as such, never
// a prompt and never the owner's words. The hub keeps these, and two releases of it read them (ADR-016): they grow by
// optional fields only.
import { z } from 'zod';
import { Actor } from './model.ts';

/** What the hub keeps of an event, and how many (ADR-020 §5, §6). Lengths are characters; `payload` is bytes of JSON. */
export const EVENT_LIMITS = {
  key: 1000, // a mail's Message-ID may be 998
  summary: 500,
  payload: 64 * 1024,
  domain: 40,
  /** Waiting at once, from one source and from all. Past either, the next one is turned away and counted. */
  waitingPerSource: 100,
  waiting: 500,
  /** Decided events kept, whichever ends first. A waiting one is never removed. */
  decided: 5000,
  decidedDays: 90,
  /** Events in one list. */
  list: 50,
} as const;

/** The component that brings events: `webhook`, `clock`. */
export const EventSourceName = z.string().regex(/^[a-z][a-z0-9]{0,19}$/, 'a source is named by a small letter, then small letters or digits, at most 20');
/** Where that component's events come from: one sender, or one account. */
export const EventOrigin = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, 'an origin has letters, digits, _ and -, at most 40');
/** `<source name>.<origin>`, such as `webhook.ci`. The hub joins the two, so no component speaks in another's name. */
export const EventSourceId = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/);

/** What sort of thing happened, as one token: `issue.opened`. Its sender may have chosen it: outside text all the same. */
export const EventKind = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/, 'a kind is one token of small letters, digits, _ . and -, at most 64');
/** Kinds only the hub gives. */
const RESERVED_KIND = 'fleet.';
/** The one event that stands for those a source brought while too many were waiting. */
export const EVENT_TURNED_AWAY = `${RESERVED_KIND}turned_away`;

/**
 * What a source hands to the door. Where it came from, its domain and what is decided about it are not here: the first
 * two are the source's registration, never something that arrived, and the last is Lysica's or the owner's.
 */
export const NewOutsideEvent = z.object({
  kind: EventKind.refine((k) => !k.startsWith(RESERVED_KIND), 'kinds that begin with «fleet.» are the hub\'s'),
  /** The source's own id of it: the same key twice from one source is the same event, kept once. */
  key: z.string().min(1).max(EVENT_LIMITS.key),
  /** When it happened, by the source's word. Without it, when it arrived. */
  at: z.string().datetime({ offset: true }).optional(),
  /** What happened, for one line. The door cleans it and cuts it to size. */
  summary: z.string().min(1),
  /** The rest, as the source has it: enough to act on without asking the source again. */
  payload: z.record(z.unknown()).optional(),
});
export type NewOutsideEvent = z.infer<typeof NewOutsideEvent>;

/** What became of an event. `attached`: to a workstream; `started`: work, by a task or a session; `carded`: the owner is asked. */
export const EVENT_OUTCOMES = ['ignored', 'noted', 'attached', 'started', 'carded'] as const;
export const EventOutcome = z.enum(EVENT_OUTCOMES);
export type EventOutcome = z.infer<typeof EventOutcome>;
export const EventState = z.enum(['waiting', ...EVENT_OUTCOMES]);
export type EventState = z.infer<typeof EventState>;

/**
 * Where an event went: `<what>:<its id>`, such as `workstream:3`, `task:12`, `session:<id>`, `card:<id>` (a decision card,
 * H-9) or `board:<id>` (a card of Lysica's board that asks the owner). Never a sentence, so it can be shown apart from outside
 * text. The hub checks a workstream and a decision card; the others it takes as said.
 */
export const EventRef = z.string().regex(/^[a-z]{1,20}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'a reference is <what>:<id>, such as workstream:3 or task:12');

/**
 * How `carded` says where, in the same words for Lysica's charter and her tool. She asks the owner by a decision card herself
 * (V-8); a line of her board that needs them still counts as asking.
 */
export const CARDED_WHERE = 'A carded event names its card: card:<id> for a decision card that still waits for the owner, board:<id> for a card of your board that asks the owner (board_pin, a line with needsOwner). You ask the owner yourself with fleet_card_ask, and card the event to the id it gives.';

/** The outcomes that say the event went somewhere, and so must say where. */
const NEEDS_REF: ReadonlySet<string> = new Set<EventOutcome>(['attached', 'started', 'carded']);

/** A decision as asked for. Who decides is the credential's to say: anything else sent along is dropped. */
export const EventTriage = z
  .object({ outcome: EventOutcome, ref: EventRef.optional() })
  .refine((t) => !NEEDS_REF.has(t.outcome) || t.ref !== undefined, { path: ['ref'], message: 'attached, started and carded need ref: where it went, such as workstream:3 or task:12' });
export type EventTriage = z.infer<typeof EventTriage>;

/** An event as listed: without its payload. */
export const OutsideEvent = z.object({
  /** The hub's, from 1. */
  id: z.number(),
  source: EventSourceId,
  kind: EventKind,
  /** The source's domain. A label and nothing more: it opens and closes nothing until domains are built (A-14). */
  domain: z.string().optional(),
  key: z.string(),
  /** When it happened, by the source's word; `receivedAt`, when it arrived, is the hub's clock. */
  at: z.string(),
  receivedAt: z.string(),
  summary: z.string(),
  /** How large the payload was, in bytes. One past EVENT_LIMITS.payload is not kept, and this still says so. */
  payloadBytes: z.number(),
  state: EventState,
  /** Absent while it waits. */
  decided: z.object({ by: Actor, at: z.string(), ref: EventRef.optional() }).optional(),
  /** Only on EVENT_TURNED_AWAY: how many times the source was turned away since `receivedAt`, and when last. */
  turnedAway: z.object({ count: z.number(), last: z.string() }).optional(),
  /** While it waits (V-17): the open workstreams that wait for its source (`WaitsFor.on`), by id. Worked out at each read and kept nowhere; absent when there is none. */
  workstreams: z.array(z.number().int()).optional(),
});
export type OutsideEvent = z.infer<typeof OutsideEvent>;

/** One event whole, asked for by its id. */
export const WholeOutsideEvent = OutsideEvent.extend({ payload: z.record(z.unknown()).optional() });
export type WholeOutsideEvent = z.infer<typeof WholeOutsideEvent>;

/** An event once decided: the hub's own words only, so the answer to a decision brings no outside text with it. */
export const TriagedEvent = OutsideEvent.pick({ id: true, source: true, state: true, decided: true });
export type TriagedEvent = z.infer<typeof TriagedEvent>;

/** A source as the queue shows it, in the hub's own words. */
export const EventSourceInfo = z.object({
  id: EventSourceId,
  domain: z.string().optional(),
  waiting: z.number(),
  /** Why it brings nothing now, or what it last refused. */
  problem: z.string().optional(),
});
export type EventSourceInfo = z.infer<typeof EventSourceInfo>;

/** The queue: how many wait in all, the sources, and the events asked for: waiting ones the oldest first, decided ones the newest first. */
export const OutsideEventList = z.object({ waiting: z.number(), sources: z.array(EventSourceInfo), events: z.array(OutsideEvent) });
export type OutsideEventList = z.infer<typeof OutsideEventList>;
