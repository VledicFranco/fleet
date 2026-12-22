// How the owner's week is measured (H-12): the time they looked at Fleet's pages, which each page reports, and what the hub
// answers of a week. Which page of Fleet, from when to when, and nothing of what was on it.
import { z } from 'zod';

const DAY_MS = 86_400_000;

/** One stretch the owner looked at one of Fleet's pages (`fleet`, `session`, …: a route's name), on the page's clock, in ms since 1970. */
export const Looked = z.object({
  page: z.string().regex(/^[a-z]{1,20}$/),
  from: z.number().int().nonnegative(),
  to: z.number().int(),
}).refine((l) => l.to > l.from && l.to - l.from <= DAY_MS, 'it ends after it began, within a day');
export type Looked = z.infer<typeof Looked>;

/** What a page sends: the stretches the hub has not taken yet (the same one again changes nothing), and the time zone the owner is in. */
export const LookReport = z.object({ zone: z.string().min(1).max(64), looked: z.array(Looked).max(1000) });
export type LookReport = z.infer<typeof LookReport>;

/** A week of the owner's, Monday to Sunday where they are. */
export interface MeasuredWeek {
  /** Its Monday, `2026-12-21`. */
  from: string;
  /** Looked at Fleet, on any page or device: a moment counts once. */
  seconds: number;
  /** The same by page: two pages looked at together each count it, so these can add up to more. */
  pages: Record<string, number>;
  /** Decision cards, and questions of Claude Code's that reached the owner. */
  asked: number;
  answered: number;
  /** What the supervisor did without asking the owner. */
  alone: number;
}

/** `GET /api/measure`. */
export interface Measured { week: MeasuredWeek; before: MeasuredWeek }
