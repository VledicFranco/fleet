// What the page keeps on the hub (ADR-016), so it is there on every device and after any redeploy: small JSON values by
// key, the owner's only. Any view may add a key (packages/web/src/data/saved.ts); the hub reads one of them, which reply of Lysica's
// they saw last (A-25), and none may decide what anyone is allowed to do. Not audited: they are the page's own memory, not acts.
import { LAST_SEEN } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import type { Router } from './router.ts';

export const MAX_VALUE = 16 * 1024;
export const MAX_KEYS = 200;
const KEY = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/;

/**
 * What the owner saw on one device they saw: a page that knows less, or was open for days, takes nothing back, however close behind another its word comes. Nor
 * does one get past the end of the log (its number is from another one): that would hide what she says next.
 */
function sees(s: FeatureState<unknown>, v: unknown, newest: number): void {
  if (!Number.isSafeInteger(v) || Number(v) < 0) throw new HttpError(400, `${LAST_SEEN} is the number of an event`);
  s.update(LAST_SEEN, (was) => Math.min(newest, Math.max(Number(v), Number.isSafeInteger(was) ? Number(was) : 0)));
}

export function stateRoutes(r: Router, hub: Hub): void {
  const page = () => hub.db.state<unknown>('page', (v) => v);
  const key = (raw: string) => { if (!KEY.test(raw)) throw new HttpError(400, 'a key starts with a letter and has only letters, digits, . _ -, at most 100'); return raw; };
  r.route('GET', '/api/state', () => ({ values: Object.fromEntries(page().all()) }), true);
  r.route('PUT', '/api/state/:key', (c) => {
    const k = key(c.params[0]);
    const v = c.body.value;
    if (v === undefined || v === null) throw new HttpError(400, 'value is required (DELETE forgets a key)');
    if (Buffer.byteLength(JSON.stringify(v)) > MAX_VALUE) throw new HttpError(400, `value is larger than ${MAX_VALUE} bytes`);
    const s = page();
    if (s.get(k) === null && s.count() >= MAX_KEYS) throw new HttpError(409, `the page already keeps ${MAX_KEYS} keys`);
    if (k === LAST_SEEN) sees(s, v, hub.db.newest()); else s.set(k, v);
    return { ok: true };
  }, true);
  r.route('DELETE', '/api/state/:key', (c) => { page().delete(key(c.params[0])); return { ok: true }; }, true);
}
