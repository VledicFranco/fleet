// Days and clock times in a time zone, from Intl alone, so the hub half and the page half agree on what «today» is. A day
// is text (2026-12-19), an instant is milliseconds, and a day can last 23 or 25 hours.
const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string): Intl.DateTimeFormat {
  const known = formats.get(zone);
  if (known) return known;
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  formats.set(zone, f);
  return f;
}

export function zoneExists(zone: string): boolean { try { format(zone); return true; } catch { return false; } }

/** What a clock in `zone` shows at `ms`, as if it were UTC. */
function wall(ms: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of format(zone).formatToParts(ms)) p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The day it is in `zone` at `ms`. */
export const dayOf = (ms: number, zone: string): string => new Date(wall(ms, zone)).toISOString().slice(0, 10);

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * The instant a clock in `zone` shows this, given as if it were UTC. Shown twice: the first. Never (the clocks jump): as
 * long after the jump as it is past it.
 */
function instantOfWall(shown: number, zone: string): number {
  const before = wall(shown - DAY_MS, zone) - (shown - DAY_MS), after = wall(shown + DAY_MS, zone) - (shown + DAY_MS);
  const right = [shown - before, shown - after].filter((t) => wall(t, zone) === shown);
  return right.length ? Math.min(...right) : shown - before;
}

/** The instant of a clock time, given in minutes after midnight, on that day. */
export const instantOf = (day: string, minutes: number, zone: string): number => instantOfWall(Date.parse(`${day}T00:00:00Z`) + minutes * MINUTE_MS, zone);

/** `text` as an instant: with its own offset, or else as a clock in `zone` shows it. Null: it is none. */
export function instantFrom(text: string, zone: string | undefined): number | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(text)) return null;
  const own = /(?:Z|[+-]\d\d:?\d\d)$/i.test(text);
  const ms = Date.parse(own ? text : `${text}Z`);
  if (Number.isNaN(ms)) return null;
  if (own) return ms;
  return zone !== undefined && zoneExists(zone) ? instantOfWall(ms, zone) : null;
}

/** An instant as a clock in `zone` shows it, with its offset: 2026-12-19T10:00:00+01:00. */
export function localIso(ms: number, zone: string): string {
  const shown = wall(ms, zone);
  const off = Math.round((shown - Math.floor(ms / 1000) * 1000) / MINUTE_MS);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${new Date(shown).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
}

/** `mon` … `sun`. */
export const weekday = (day: string): string => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${day}T00:00:00Z`).getUTCDay()];
