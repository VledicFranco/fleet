// What a browser request must show now that the page needs no password (ADR-013). The cookie is free to whoever reaches
// the hub, so the hub must make sure the page asking is its own:
// - DNS rebinding: a site the owner visits can point its own name at 127.0.0.1 and then talk to the hub as if it were
//   that site. Its requests carry its name in Host, so Host must be one the hub answers to: an IP address (a page
//   cannot be same-origin with an address it does not serve from), localhost, a Tailscale name (*.ts.net, whose DNS
//   no outsider controls), the public URL's host, or one the owner listed in FLEET_HUB_ALLOWED_HOSTS.
// - Another port on the same computer is the same site to SameSite cookies, so a page there (a dev server a session
//   started) would send the cookie: a browser's Origin, when sent, must be the hub's own (Host), and a write must be
//   JSON, which no form can send and fetch sends cross-origin only after a preflight the hub never answers.
// A request with a bearer token and no cookie is not a browser's (a page cannot learn a token): server.ts checks every
// other one (login, anything with the cookie, anything without a bearer), so a made-up bearer does not skip the check.
import net from 'node:net';

/**
 * A Host header or URL host, parsed once for every check here: the name in lower case without a trailing dot (the same
 * DNS name) and the port if one is written. An IPv6 address only in brackets; anything else that is not a DNS name or
 * an address (`evil.com:abc`, `a:1:2`) is null, and refused.
 */
export function parseHost(host: string | undefined): { name: string; port: string | null } | null {
  const h = (host ?? '').trim().toLowerCase();
  const v6 = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/.exec(h);
  if (v6) return net.isIPv6(v6[1]) ? { name: v6[1], port: v6[2] ?? null } : null;
  const m = /^([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)\.?(?::(\d{1,5}))?$/.exec(h);
  return m ? { name: m[1], port: m[2] ?? null } : null;
}

/** The name in a Host header or URL host ('' when it is not one). */
export const hostName = (host: string): string => parseHost(host)?.name ?? '';

/**
 * Whether a browser's Origin is the page the hub serves at `host`: http or https, the same name, and the same port,
 * an unwritten one on either side being the Origin's scheme's default (so `http://x` is never `x:443`). The scheme
 * itself is not compared: behind `tailscale serve` the hub sees http for an https page.
 */
export function originMatches(origin: string, host: string | undefined): boolean {
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  const fallback = u.protocol === 'http:' ? '80' : u.protocol === 'https:' ? '443' : null;
  if (!fallback) return false;
  const o = parseHost(u.host), h = parseHost(host);
  return !!o && !!h && o.name === h.name && (o.port ?? fallback) === (h.port ?? fallback);
}

/** Whether the hub answers a browser that calls it `host` (a Host header). `extra`: names the owner allowed. */
export function hostAllowed(host: string | undefined, extra: readonly string[]): boolean {
  const p = parseHost(host);
  if (!p) return false;
  if (net.isIP(p.name)) return true; // an address, v4 or v6
  if (p.name === 'localhost' || p.name.endsWith('.ts.net')) return true;
  return extra.some((e) => parseHost(e)?.name === p.name);
}

export interface BrowserRequest { method: string; host?: string; origin?: string; contentType?: string }

/** Why the hub refuses this browser request, or null. */
export function browserRefusal(r: BrowserRequest, extra: readonly string[]): string | null {
  if (!hostAllowed(r.host, extra)) return `this hub does not answer to ${r.host ? hostName(r.host) : 'a request without Host'}: add the name to FLEET_HUB_ALLOWED_HOSTS if it is yours`;
  if (r.origin !== undefined && !originMatches(r.origin, r.host)) return 'a page from another origin cannot call the hub';
  // Only POST can come from a form; PUT and DELETE from another origin always need a preflight.
  if (r.method === 'POST' && !/^application\/json\b/i.test(r.contentType ?? '')) return 'a write from the page is JSON (content-type: application/json)';
  return null;
}

/** The names FLEET_HUB_ALLOWED_HOSTS (comma-separated) and the public URL add to the defaults. */
export function allowedHosts(env: NodeJS.ProcessEnv, publicUrl: string): string[] {
  const out = (env.FLEET_HUB_ALLOWED_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  try { out.push(new URL(publicUrl).host); } catch { /* a bad public URL adds nothing */ }
  return out;
}
