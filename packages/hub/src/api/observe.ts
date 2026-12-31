// What failed, what was refused and which tools the supervisor used (O-4), and how the computers hold up (O-19), in numbers by
// day: for the owner and for her.
import { COUNTED_DAYS } from '@fleet/protocol';
import { isDay } from '../days.ts';
import { HttpError } from '../errors.ts';
import type { Observe } from '../observe/index.ts';
import type { Ctx, Router } from './router.ts';

/** A week, where nobody says how many. */
const DAYS = 7;

/** The days a call asks for: how many, and up to which. */
function daysOf(c: Ctx): [days: number, until?: string] {
  const days = Number(c.url.searchParams.get('days') ?? DAYS), until = c.url.searchParams.get('until') ?? undefined;
  if (!Number.isInteger(days) || days < 1 || days > COUNTED_DAYS) throw new HttpError(400, `days is a whole number from 1 to ${COUNTED_DAYS}`);
  if (until !== undefined && !isDay(until)) throw new HttpError(400, 'until is a day, such as 2026-12-24');
  return [days, until];
}

export function observeRoutes(r: Router, observe: Observe): void {
  r.route('GET', '/api/observe', (c) => observe.read(...daysOf(c)));
  r.route('GET', '/api/observe/health', (c) => observe.health(...daysOf(c)));
}
