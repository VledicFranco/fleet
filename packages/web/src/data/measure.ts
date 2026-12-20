// The port to the measure (docs/spec.md «The measure»): the weeks the hub counted, and this page's word that it was
// looked at. A report outlives the page that sends it (`keepalive`), so the last seconds before it closes count too.
import { get } from './api.ts';

export interface MeasureWeek {
  /** The week's Monday, YYYY-MM-DD, in the hub's time zone. */
  week: string;
  /** The day counting began in it: its Monday, or later when Fleet started counting midway. */
  since: string;
  /** Time the owner looked at Fleet's pages. */
  seconds: number;
  cards: number;
  acts: number;
}
/** A week missing from `weeks` has no data: the hub did not count in it. */
export interface MeasureInfo { thisWeek: string; weeks: MeasureWeek[] }

export const getMeasure = (): Promise<MeasureInfo> => get<MeasureInfo>('/api/measure');

/** Whether the hub took it. Never throws and says nothing to the owner: a hub away just counts less. */
export async function sendLooked(seconds: number): Promise<boolean> {
  try {
    const r = await fetch('/api/measure/looked', {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seconds }),
    });
    return r.ok;
  } catch { return false; }
}
