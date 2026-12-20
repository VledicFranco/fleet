// The measure's routes (docs/spec.md «The measure», roadmap B-3), both the owner's only: what the page reads, and the
// page's word that it is being looked at. Nothing in the hub decides anything by these numbers, and a report is not
// audited: it is the page's own heartbeat, not an act.
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { MeasureBook } from '../measure/index.ts';
import { weekOf } from '../rules/index.ts';
import type { Router } from './router.ts';

export function measureRoutes(r: Router, hub: Hub): void {
  const book = () => new MeasureBook(hub.db);
  r.route('GET', '/api/measure', () => ({
    thisWeek: weekOf(Date.now()),
    weeks: book().weeks().map((w) => ({ week: w.week, since: w.since, seconds: Math.round(w.lookedMs / 1000), cards: w.cards, acts: w.acts })),
  }), true);
  r.route('POST', '/api/measure/looked', (c) => {
    const s = c.body.seconds;
    if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) throw new HttpError(400, 'seconds must be a number over 0');
    book().looked(s * 1000);
    return { ok: true };
  }, true);
}
