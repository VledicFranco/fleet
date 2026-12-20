// The logins under way on a provider's page (OAuth with PKCE): what is sent along, and what proves that the answer belongs
// to it. Kept in the database, since a release can replace this hub while the owner is at the provider, and used once.
import crypto from 'node:crypto';
import { z } from '@fleet/plugin-kit';
import type { FeatureState } from '../store/index.ts';
import type { StateOf } from './store.ts';

const OPEN_MS = 20 * 60_000;
const Login = z.object({ instance: z.string(), verifier: z.string(), redirectUri: z.string(), until: z.number() });
export type Login = z.infer<typeof Login>;

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');

export class Logins {
  private readonly rows: FeatureState<Login>;

  constructor(db: StateOf, private readonly now: () => number) { this.rows = db.state('plugins.logins', (v) => Login.parse(v)); }

  /** `ask` gives the provider's page for it, or null when there is none: then nothing is kept. */
  begin(instance: string, redirectUri: string, ask: (o: { redirectUri: string; state: string; challenge: string }) => string | null): string | null {
    const state = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
    const url = ask({ redirectUri, state, challenge: sha(verifier) });
    if (url === null) return null;
    for (const [k, l] of this.rows.all()) if (l.until < this.now()) this.rows.delete(k);
    this.rows.set(sha(state), { instance, verifier, redirectUri, until: this.now() + OPEN_MS });
    return url;
  }

  /** The login this answer belongs to, once: whatever comes of it, it is used. Null: there is none, or it took too long. */
  take(state: string): Login | null {
    const key = sha(state), login = this.rows.get(key);
    this.rows.delete(key);
    return login && login.until >= this.now() ? login : null;
  }
}
