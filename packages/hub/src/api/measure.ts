// The owner's week (H-12): their pages report how long they were looked at, and read the numbers back. The owner's alone: how
// long they look is nobody else's to read, Lysica's neither. Not audited: a page's own report, not an act.
import type { Measure } from '../measure/index.ts';
import type { Router } from './router.ts';

export function measureRoutes(r: Router, measure: Measure): void {
  r.route('GET', '/api/measure', () => measure.read(), true);
  r.route('POST', '/api/measure', (c) => { measure.looked(c.body); return { ok: true }; }, true);
}
