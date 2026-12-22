// When a schedule is due, pure: a time on the owner's clock as an instant, through the changes of their zone's offset.
// - A time the clock skips (summer time begins) is due as much later as the clock jumped: 02:30 at what is then 03:30.
// - A time the clock shows twice (summer time ends) is due once, the first time.
import { WEEKDAYS, type Schedule } from '@fleet/protocol';

const DAY_MS = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** What the clock in `zone` shows at an instant, as if it were UTC, to the second. */
export function wallClock(at: number, zone: string): number {
  let format = formats.get(zone);
  if (!format) formats.set(zone, format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** `2030-01-31 09:00`, on the clock in `zone`. */
export const shown = (at: number, zone: string): string => new Date(wallClock(at, zone)).toISOString().slice(0, 16).replace('T', ' ');

/** The instant at which the clock in `zone` shows `wall`. */
function instantOf(wall: number, zone: string): number {
  // The offset a day before and a day after: between them lies at most one change.
  const [before, after] = [wall - DAY_MS, wall + DAY_MS].map((at) => wallClock(at, zone) - at);
  const real = [wall - before, wall - after].filter((at) => wallClock(at, zone) === wall);
  return real.length ? Math.min(...real) : wall - before;
}

/** Every instant `s` is due after `from`, up to and including `to`, the earliest first. */
export function dueBetween(s: Pick<Schedule, 'time' | 'date' | 'weekdays'>, zone: string, from: number, to: number): number[] {
  const [hours, minutes] = s.time.split(':').map(Number);
  const due = (day: number) => instantOf(day + (hours * 60 + minutes) * 60_000, zone);
  const within = (at: number) => at > from && at <= to;
  if (s.date) return [due(Date.parse(`${s.date}T00:00:00Z`))].filter(within);
  const out = new Set<number>(); // a day a zone skips whole falls on the next one's instant
  const dayOf = (at: number) => Math.floor(wallClock(at, zone) / DAY_MS) * DAY_MS;
  for (let day = dayOf(from) - DAY_MS; day <= dayOf(to) + DAY_MS; day += DAY_MS) {
    if (s.weekdays && !s.weekdays.includes(WEEKDAYS[new Date(day).getUTCDay()])) continue;
    const at = due(day);
    if (within(at)) out.add(at);
  }
  return [...out].sort((a, b) => a - b);
}
