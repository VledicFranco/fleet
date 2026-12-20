// What the page keeps on the hub (ADR-016), so it is there on every device and after any redeploy: small JSON values by
// key, the owner's only. Any view may add a key (packages/web/src/data/saved.ts); nothing in the hub reads them, and
// none may decide what anyone is allowed to do. Not audited: they are the page's own memory, not acts.
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { Router } from './router.ts';

export const MAX_VALUE = 16 * 1024;
export const MAX_KEYS = 200;
const KEY = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/;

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
    s.set(k, v);
    return { ok: true };
  }, true);
  r.route('DELETE', '/api/state/:key', (c) => { page().delete(key(c.params[0])); return { ok: true }; }, true);
}
