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

/** The name in a Host header or URL host, lower case, without its port, IPv6 brackets or a trailing dot. */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']') === -1 ? undefined : h.indexOf(']'));
  return h.replace(/:\d*$/, '').replace(/\.$/, '');
}

/** A Host header or URL host as one comparable key: lower case, no trailing dot, no default port (80, 443). */
export function hostKey(host: string): string {
  const h = host.trim().toLowerCase();
  const m = /^(\[[^\]]*\]|[^:]*)(?::(\d*))?$/.exec(h);
  if (!m) return h;
  const port = m[2] && m[2] !== '80' && m[2] !== '443' ? `:${m[2]}` : '';
  return `${m[1].replace(/\.$/, '')}${port}`;
}

/** Whether a browser's Origin is the page the hub serves at `host` (both sides normalised the same way). */
export function originMatches(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try { return hostKey(new URL(origin).host) === hostKey(host); } catch { return false; }
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Whether the hub answers a browser that calls it `host` (a Host header). `extra`: names the owner allowed. */
export function hostAllowed(host: string | undefined, extra: readonly string[]): boolean {
  if (!host) return false;
  const name = hostName(host);
  if (!name) return false;
  if (IPV4.test(name) || name.includes(':')) return true; // an address, v4 or v6
  if (name === 'localhost' || name.endsWith('.ts.net')) return true;
  return extra.some((e) => hostName(e) === name);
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
