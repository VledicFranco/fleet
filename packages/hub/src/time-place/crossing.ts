// Whether a forecast is past a threshold, pure, and the event that says so.
import type { NewOutsideEvent, WeatherMeasure, WeatherThreshold } from '@fleet/protocol';
import type { Hour } from './open-meteo.ts';
import { shown } from './when.ts';

const HOUR_MS = 3_600_000;
const NAMES: Record<WeatherMeasure, { name: string; unit: string }> = {
  temperature: { name: 'temperature', unit: '°C' },
  precipitation: { name: 'precipitation in an hour', unit: 'mm' },
  precipitationChance: { name: 'chance of precipitation', unit: '%' },
  gusts: { name: 'wind gusts', unit: 'km/h' },
};

/** `first`: the first hour past the threshold; `most`: the one furthest past it. */
export interface Past { first: Hour; most: Hour }

/** From the current hour on, for `t.hours`: past the threshold in one of them, in none, or `unknown` when none is and some are missing. */
export function standing(t: WeatherThreshold, hours: readonly Hour[], now: number): Past | 'clear' | 'unknown' {
  const from = now - HOUR_MS;
  const seen = hours.filter((h) => h.at > from && h.at <= from + t.hours * HOUR_MS).sort((a, b) => a.at - b.at);
  const past = seen.filter((h) => (t.above !== undefined ? h.value > t.above : h.value < t.below!));
  if (past.length) return { first: past[0], most: past.reduce((a, b) => ((t.above !== undefined ? b.value > a.value : b.value < a.value) ? b : a)) };
  return seen.length < t.hours ? 'unknown' : 'clear';
}

export function crossed(t: WeatherThreshold, { first, most }: Past, zone: string, now: number): NewOutsideEvent {
  const { name, unit } = NAMES[t.measure];
  const bound = t.above !== undefined ? `above ${t.above}` : `below ${t.below}`;
  const at = new Date(now).toISOString();
  const said = (h: Hour) => ({ at: shown(h.at, zone), value: h.value });
  return {
    kind: 'weather.threshold', key: at, at,
    summary: `Forecast: ${name} ${bound} ${unit} from ${shown(first.at, zone)}, ${t.above !== undefined ? 'highest' : 'lowest'} ${most.value} ${unit} at ${shown(most.at, zone)}`,
    payload: { measure: t.measure, unit, ...(t.above !== undefined ? { above: t.above } : { below: t.below }), hours: t.hours, first: said(first), most: said(most), timeZone: zone },
  };
}
