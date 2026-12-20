// The login at Google: the page the owner is sent to, the swap of its code for a lasting token, access tokens from that,
// and giving it back. Only the two read-only calendar permissions are ever asked for, so Google itself refuses any write.
import { AuthNeeded, NeedsSetup, RetryAfter, z, type OAuthDef } from '@fleet/plugin-kit';
import type { Config, Ctx, Data } from './model.ts';

const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'];
const HOUR_MS = 3_600_000;

const Granted = z.object({
  access_token: z.string().min(1), expires_in: z.number().nullish(), refresh_token: z.string().nullish(), scope: z.string().nullish(),
});
const Refused = z.object({ error: z.string() });
const Access = z.object({ token: z.string(), until: z.number() });
const access = (ctx: Ctx) => ctx.state('access', (v) => Access.parse(v));

export const NOT_LOGGED_IN = 'Log in with Google to read this calendar';
const OVER = 'Google no longer accepts this login: log in again';

/** An error with a code: the hub logs the code and never the words. */
export const coded = (message: string, code: string): Error => Object.assign(new Error(message), { code });

/** What an answer that is not a good one means for any of Google's services here. Its text is read for what it is, never repeated. */
export async function refusal(res: Response, now: Date): Promise<Error> {
  const body = await res.text().catch(() => '');
  if (res.status === 429 || (res.status === 403 && /(rate|daily|usage).?limit|quota/i.test(body))) {
    // The day's share is used up: asking again every few minutes would only use tomorrow's.
    if (/per\s?day|daily/i.test(body)) return new RetryAfter(HOUR_MS);
    const said = res.headers.get('retry-after') ?? '';
    const ms = /^\d+$/.test(said) ? Number(said) * 1000 : Date.parse(said) - now.getTime();
    return new RetryAfter(ms > 0 ? ms : 60_000);
  }
  if (res.status === 401) return new AuthNeeded(OVER);
  const scope = /insufficient.{0,20}scope|scope.{0,20}insufficient/i.test(body);
  if (res.status === 403 && scope) return new AuthNeeded('Google did not give both permissions: log in again and leave both ticked');
  if (res.status === 403) return new NeedsSetup(
    'Google refuses this client. In its project the Calendar MCP server has to be on and the client marked as for an AI-powered agent, and a work account\'s '
      + 'administrator can forbid either'
  );
  return coded(`Google answered ${res.status}`, `http-${res.status}`);
}

async function ask(ctx: Ctx, form: Record<string, string>): Promise<z.infer<typeof Granted>> {
  const id = ctx.config.clientId, secret = ctx.secret('clientSecret');
  if (!id || !secret) throw new NeedsSetup('The client ID and its secret are both needed: copy them from Google');
  const res = await ctx.fetch(TOKEN, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...form }).toString(),
  });
  if (res.ok) return Granted.parse(await res.json());
  if (res.status === 400 || res.status === 401) {
    const said = Refused.safeParse(await res.clone().json().catch(() => null));
    const error = said.success ? said.data.error : '';
    // A lasting token another client was given, once the owner changed the client: only a new login helps.
    const another = error === 'unauthorized_client' && form.grant_type === 'refresh_token';
    if (error === 'invalid_grant' || another) throw new AuthNeeded(OVER);
    if (error === 'invalid_client' || error === 'unauthorized_client') throw new NeedsSetup('Google does not know this client ID and secret: copy both again');
    if (error === 'redirect_uri_mismatch') throw new NeedsSetup(
      'Google does not have Fleet\'s redirect address for this client: add the one shown beside the login button'
    );
    if (/^admin_policy|^org_internal$/.test(error)) throw new NeedsSetup('The account\'s administrator does not allow this login');
  }
  throw await refusal(res, ctx.now());
}

const keep = (ctx: Ctx, g: z.infer<typeof Granted>): string => {
  access(ctx).set('token', { token: g.access_token, until: ctx.now().getTime() + (g.expires_in ?? 3600) * 1000 });
  return g.access_token;
};

/** An access token that is good for a minute more; `fresh`: not the one kept, which Google just refused. */
async function accessToken(ctx: Ctx, fresh: boolean): Promise<string> {
  const kept = access(ctx).get('token');
  if (!fresh && kept && kept.until > ctx.now().getTime() + 60_000) return kept.token;
  const refresh = ctx.secret('refreshToken');
  if (!refresh) throw new AuthNeeded(NOT_LOGGED_IN);
  return keep(ctx, await ask(ctx, { grant_type: 'refresh_token', refresh_token: refresh }));
}

/** A request as the owner. A refused token is renewed once; refused again, the login is over. */
export async function asOwner(ctx: Ctx, request: (token: string) => Promise<Response>): Promise<Response> {
  if (!ctx.secret('refreshToken')) throw new AuthNeeded(NOT_LOGGED_IN);
  const res = await request(await accessToken(ctx, false));
  return res.status === 401 ? request(await accessToken(ctx, true)) : res;
}

/** `begun`: what was kept for the login before, which may have been another account's, is to be forgotten. */
export const googleLogin = (begun: (ctx: Ctx) => void): OAuthDef<Config, Data> => ({
  start(ctx, o) {
    if (ctx.config.how !== 'google') return null;
    if (!ctx.config.clientId || !ctx.secret('clientSecret')) throw new NeedsSetup('First save the client ID and its secret');
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: ctx.config.clientId, redirect_uri: o.redirectUri, response_type: 'code', scope: SCOPES.join(' '), state: o.state,
      code_challenge: o.challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent',
    }).toString()}`;
  },
  async exchange(ctx, o) {
    const g = await ask(ctx, { grant_type: 'authorization_code', code: o.code, redirect_uri: o.redirectUri, code_verifier: o.verifier });
    const given = new Set((g.scope ?? '').split(' '));
    if (!SCOPES.every((s) => given.has(s))) throw new NeedsSetup('Google did not give both permissions: log in again and leave both ticked');
    if (!g.refresh_token) throw new NeedsSetup('Google gave a login that does not last: log in again');
    ctx.saveSecret('refreshToken', g.refresh_token);
    keep(ctx, g);
    begun(ctx);
  },
});

/** Ends the access at Google. Best effort: it is also under «Third-party connections» in the Google account. A 400: it was over already. */
export async function revoke(ctx: Ctx): Promise<void> {
  const token = ctx.secret('refreshToken');
  if (!token) return;
  const res = await ctx.fetch(REVOKE, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString(),
  });
  if (!res.ok && res.status !== 400) throw coded('Google did not end the login', `http-${res.status}`);
}
