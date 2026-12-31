// A workstream (A-21): an objective the owner states once and Fleet holds until it ends: what it is for, when it is
// finished, a timeline that only grows, the next step, what it waits for, and what was learned. It may be part of another
// one, and it groups tasks (model.ts, TaskInfo) without replacing them. A to-do (A-13) is one of these with a mark that says
// who does it. The hub keeps these as they are here, and two releases of it read them (ADR-016): they grow by optional fields only.
import { z } from 'zod';
import { EventRef } from './events.ts';
import { WrittenWith } from './model.ts';

/** Who wrote something, from the credential it came with; `fleet` is the hub itself. Never from the request. */
export const WorkstreamSource = z.enum(['owner', 'lysica', 'fleet']);
export type WorkstreamSource = z.infer<typeof WorkstreamSource>;

export const WAIT_KINDS = ['person', 'date', 'document'] as const;
/**
 * What a workstream waits for; for a date, `what` is the day itself (YYYY-MM-DD). `on` (V-17): what outside Fleet it hears that by, today always a source of outside events as `source:<its id>`, such as
 * `source:webhook.ci`: what comes from there names this workstream to Lysica. A match of ids and nothing more: no proof of who wrote it, and leave for nothing.
 */
export const WaitsFor = z.object({ kind: z.enum(WAIT_KINDS), what: z.string(), on: EventRef.optional() });
export type WaitsFor = z.infer<typeof WaitsFor>;

/** Who does a to-do (A-13): the owner, or Lysica. */
export const TODO_DOERS = ['owner', 'lysica'] as const;
export type TodoDoer = (typeof TODO_DOERS)[number];

/** What the owner or Lysica adds. `task_started` links a task to the workstream. */
export const ADDED_KINDS = ['note', 'event', 'decision', 'task_started'] as const;
/**
 * Every entry: `plan` records each change of the next step and of the domain, `closed` (with the lesson) and `reopened` each end and each
 * return, and `task_finished` is written by the hub alone.
 */
export const ENTRY_KINDS = [...ADDED_KINDS, 'plan', 'closed', 'reopened', 'task_finished'] as const;

/** One entry of a timeline: written once, never changed. */
export const WorkstreamEntry = z.object({
  at: z.string(),
  kind: z.enum(ENTRY_KINDS),
  source: WorkstreamSource,
  text: z.string(),
  /** The words are a worker's, a page's or another person's: data, whoever added them, never the owner's word. */
  outside: z.literal(true).optional(),
  /** Of the text, when it is Lysica's; `untrusted` also on another's that names a label she wrote so (`domain` below). */
  integrity: WrittenWith.optional(),
  /** The task it is about. */
  task: z.number().optional(),
  /** The outside event it is about, by the hub's id (V-17): its summary, which the hub wrote here as it was attached. */
  event: z.number().int().optional(),
});
export type WorkstreamEntry = z.infer<typeof WorkstreamEntry>;

/** `integrity` only on Lysica's words (model.ts). */
const said = { by: WorkstreamSource, at: z.string(), integrity: WrittenWith.optional() };

export const Workstream = z.object({
  id: z.number(),
  objective: z.string(),
  /** When it is finished, in words. */
  done: z.string(),
  /**
   * The id of one of the owner's domains (domains.ts), or a label: from a hub without a domains file, or from before the hub
   * checked it. Lysica may set it, so it groups and shows, and opens and closes nothing: no permission, secret or folder may
   * ever be decided by it.
   */
  domain: z.string().optional(),
  /** It is a to-do, one thing to be done once, and who does it. Absent: a workstream. It gives nobody leave for anything. */
  todo: z.enum(TODO_DOERS).optional(),
  /** The workstream it is part of. */
  parent: z.number().optional(),
  by: WorkstreamSource,
  /** Of the objective, `done` and a domain that is a label, when Lysica opened it. */
  integrity: WrittenWith.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  next: z.object({ step: z.string(), ...said }).optional(),
  waits: WaitsFor.extend(said).optional(),
  /** The tasks linked to it, by id. */
  tasks: z.array(z.number()).optional(),
  /** The latest thing that happened, in the owner's, Lysica's or the hub's words: never an `outside` entry, a plan, a close or a return. */
  last: WorkstreamEntry.optional(),
  /** Present while it is closed; the timeline keeps the lesson of every close. */
  closed: z.object({ lesson: z.string(), ...said }).optional(),
});
export type Workstream = z.infer<typeof Workstream>;
