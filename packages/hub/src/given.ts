// What a request gave, as whoever keeps it needs it: a text and an id, each checked here and refused with a 400 that says what
// was asked for, by the field's name and never with what was given. Used by the workstreams; the memory, tasks, events and idle
// routes still have an `idOf` of their own. Pure.
import { redact } from '@fleet/memory';
import { visible } from '@fleet/protocol';
import { HttpError } from './errors.ts';

/**
 * A required text within its length, without the characters that print as nothing (one inside a secret would hide it); a
 * secret belongs in the vault. Both as for memory's facts.
 */
export function textOf(v: unknown, name: string, max: number): string {
  const t = typeof v === 'string' ? visible(v).trim() : '';
  if (!t) throw new HttpError(400, `${name} is required`);
  if (t.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  if (redact(t).redacted) throw new HttpError(400, `${name} looks like it holds a password or a token: that goes in the vault`);
  return t;
}

/** An id as a request gives it: a whole number from 1. */
export function idOf(v: unknown, name: string): number {
  const n = typeof v === 'number' || (typeof v === 'string' && v !== '') ? Number(v) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, `${name} is an id: a whole number from 1`);
  return n;
}
