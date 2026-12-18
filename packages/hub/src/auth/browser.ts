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
 * Whether a browser's Origin is the page the hub serves at `host`: http or https and the same name, and then:
 * - Host with a port (`127.0.0.1:7300`, how the hub is reached directly): the Origin's port, an unwritten one being its
 *   scheme's default, is that port.
 * - Host without one: browsers never write a default port, so it was 80 or 443, and the hub cannot tell which. Only
 *   `tailscale serve` reaches it that way (https on 443, forwarded as http with the name as Host), so only an https
 *   Origin without a port matches: a page on http port 80 of the same name never does. A hub served on plain port 80
 *   is not supported.
 */
export function originMatches(origin: string, host: string | undefined): boolean {
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  const fallback = u.protocol === 'http:' ? '80' : u.protocol === 'https:' ? '443' : null;
  if (!fallback) return false;
  const o = parseHost(u.host), h = parseHost(host);
  if (!o || !h || o.name !== h.name) return false;
  if (h.port === null) return u.protocol === 'https:' && o.port === null;
  return (o.port ?? fallback) === h.port;
}

/** The hub's own page on plain http port 80: same name, Host without a port, an http Origin without one. */
function plainPort80(origin: string, host: string | undefined): boolean {
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  const o = parseHost(u.host), h = parseHost(host);
  return u.protocol === 'http:' && !!o && !!h && o.name === h.name && o.port === null && h.port === null;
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
  if (!hostAllowed(r.host, extra)) {
    const called = !r.host ? 'a request without Host' : hostName(r.host) || `a Host it cannot read (${r.host.slice(0, 40)})`;
    return `this hub does not answer to ${called}: add the name to FLEET_HUB_ALLOWED_HOSTS if it is yours`;
  }
  if (r.origin !== undefined && !originMatches(r.origin, r.host)) {
    if (plainPort80(r.origin, r.host)) return 'the page is served on plain http port 80, which the hub does not support (a Host without a port is taken as tailscale serve\'s https, and an http page on port 80 cannot be told from another site there): use another port, or tailscale serve --https';
    return 'a page from another origin cannot call the hub';
  }
  // Only POST can come from a form; PUT and DELETE from another origin always need a preflight.
  if (r.method === 'POST' && !/^application\/json\b/i.test(r.contentType ?? '')) return 'a write from the page is JSON (content-type: application/json)';
  return null;
}

/**
 * The names FLEET_HUB_ALLOWED_HOSTS (comma-separated; a URL is taken for its host, a Unicode name in its punycode form)
 * and the public URL add to the defaults, and the entries that name no host, for the hub to warn about.
 */
export function allowedHosts(env: NodeJS.ProcessEnv, publicUrl: string): { hosts: string[]; unreadable: string[] } {
  const hosts: string[] = [], unreadable: string[] = [];
  const add = (raw: string) => {
    let host = raw;
    try { host = new URL(raw.includes('://') ? raw : `http://${raw}`).host; } catch { /* left as written: refused below */ }
    if (parseHost(host)) hosts.push(host); else unreadable.push(raw);
  };
  for (const e of (env.FLEET_HUB_ALLOWED_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) add(e);
  try { hosts.push(new URL(publicUrl).host); } catch { /* a bad public URL adds nothing */ }
  return { hosts, unreadable };
}
