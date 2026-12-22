// The forecast of Open-Meteo (https://open-meteo.com/en/docs): no key, free for private use. It is told the place, to two
// decimals (about a kilometre), and which measures, and nothing else. Only numbers of its answer are taken, and what went
// wrong is said in Fleet's words: nothing it writes gets further than this file.
import { TooLarge } from '@fleet/plugin-kit';
import type { WeatherMeasure } from '@fleet/protocol';
import { capped } from '../capped.ts';

export interface Hour { at: number; value: number }
export interface ForecastAsk { latitude: number; longitude: number; measures: WeatherMeasure[]; hours: number }
/** The port of a weather source: each measure by the hour, from the current hour on. An hour it does not know is left out. */
export type Forecast = (ask: ForecastAsk, signal: AbortSignal) => Promise<Map<WeatherMeasure, Hour[]>>;

/** Why there is no forecast, in Fleet's own words. */
export class NoForecast extends Error {}

const URL_BASE = 'https://api.open-meteo.com/v1/forecast';
const TIMEOUT_MS = 20_000;
/** A week of every measure is some 10 KB. */
const MAX_ANSWER = 1024 * 1024;
const VARIABLES: Record<WeatherMeasure, string> = { temperature: 'temperature_2m', precipitation: 'precipitation', precipitationChance: 'precipitation_probability', gusts: 'wind_gusts_10m' };

export function openMeteo(ask: typeof fetch = (...a) => fetch(...a)): Forecast {
  return async ({ latitude, longitude, measures, hours }, signal) => {
    const q = new URLSearchParams({
      latitude: latitude.toFixed(2), longitude: longitude.toFixed(2), hourly: measures.map((m) => VARIABLES[m]).join(','),
      forecast_hours: String(hours), timeformat: 'unixtime', temperature_unit: 'celsius', wind_speed_unit: 'kmh', precipitation_unit: 'mm',
    });
    let answer: unknown;
    try {
      // A redirect would take the place to somebody else.
      const r = await ask(`${URL_BASE}?${q}`, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
      if (!r.ok) throw new NoForecast(`HTTP ${r.status}`);
      answer = await (await capped(r, MAX_ANSWER)).json();
    } catch (e) {
      if (e instanceof NoForecast) throw e;
      throw new NoForecast(e instanceof TooLarge ? 'its answer is too large' : e instanceof SyntaxError ? 'its answer is not JSON' : 'no answer');
    }
    const hourly = (answer as { hourly?: Record<string, unknown> } | null)?.hourly;
    const times = hourly?.time;
    if (!Array.isArray(times)) throw new NoForecast('its answer has no hours');
    return new Map(measures.map((m) => {
      const values = hourly![VARIABLES[m]];
      return [m, Array.isArray(values) ? times.flatMap((t, i) => (Number.isFinite(t) && Number.isFinite(values[i]) ? [{ at: t * 1000, value: values[i] as number }] : [])) : []];
    }));
  };
}
