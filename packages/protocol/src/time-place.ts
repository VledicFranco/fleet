// The owner's time and place (E-3): their time zone, the schedules whose time coming is an outside event, and the place and
// thresholds of the weather, as they write them in one JSON file the hub reads. Here are its shape and every reason to
// refuse one; each problem carries the path of what is wrong, which the hub turns into a line, and quotes nothing
// of the file: Lysica and the log get it (hub/src/json.ts `plain`). The file grows by optional
// keys only: the files owners have must go on being read.
import { z } from 'zod';
import { DomainId } from './domains.ts';
import { EVENT_LIMITS, EventOrigin } from './events.ts';

/** In the order of `Date.getUTCDay`. */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const isZone = (zone: string): boolean => { try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; } };
const isDate = (date: string): boolean => { const t = Date.parse(`${date}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().startsWith(date); };
const unique = (list: ReadonlyArray<{ id: string }>, ctx: z.RefinementCtx) => list.forEach(({ id }, i) => {
  if (list.findIndex((x) => x.id === id) < i) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'another one here already has this id' });
});

/** A time of the day in the owner's zone: on one date, on some weekdays, or every day. */
export const Schedule = z.object({
  id: EventOrigin,
  /** What the event says. */
  summary: z.string().trim().min(1).max(EVENT_LIMITS.summary),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time is written 09:00, from 00:00 to 23:59'),
  date: z.string().regex(/^\d{4}-\d\d-\d\d$/, 'a date is written 2030-01-31').refine(isDate, 'there is no such date').optional(),
  weekdays: z.array(z.enum(WEEKDAYS)).min(1).optional(),
  domain: DomainId.optional(),
}).strict().refine((s) => !s.date || !s.weekdays, { path: ['weekdays'], message: 'a schedule has a date or weekdays, not both' });
export type Schedule = z.infer<typeof Schedule>;

export const WeatherThreshold = z.object({
  id: EventOrigin,
  /** °C; mm in an hour, snow as water; % of a chance; km/h. */
  measure: z.enum(['temperature', 'precipitation', 'precipitationChance', 'gusts']),
  above: z.number().optional(),
  below: z.number().optional(),
  /** How far ahead the forecast is looked at. */
  hours: z.number().int().min(1).max(168).default(24),
  domain: DomainId.optional(),
}).strict().refine((t) => (t.above === undefined) !== (t.below === undefined), 'a threshold has above or below, one of the two');
export type WeatherThreshold = z.infer<typeof WeatherThreshold>;
export type WeatherMeasure = WeatherThreshold['measure'];

export const TimePlace = z.object({
  timeZone: z.string().refine(isZone, 'no such time zone: write an IANA name, such as Etc/UTC'),
  schedules: z.array(Schedule).superRefine(unique).default(() => []),
  weather: z.object({
    /** Written out by the owner, since it is who gets to know the place. */
    source: z.literal('open-meteo'),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    thresholds: z.array(WeatherThreshold).min(1).superRefine(unique),
  }).strict().optional(),
}).strict();
export type TimePlace = z.infer<typeof TimePlace>;
