// The host a link goes to, said beside it wherever somebody else can choose the address: what a plugin read, and what
// Lysica wrote. The words on a link are only a claim. A long host loses its beginning, never its end, for whose it is
// stands in its last words: `accounts.example.com.evil.test` is evil.test's.

/** The host as the browser will read it (after any `user@`, in ASCII), or '' when the address has none. */
export const hostOf = (href: string): string => { try { return new URL(href).host; } catch { return ''; } };

export const shortHost = (host: string, max = 28): string => (host.length > max ? `…${host.slice(1 - max)}` : host);

export function Host({ href }: { href: string }) {
  const host = hostOf(href);
  return host ? <small className="host" title={host} data-testid="link-host">{shortHost(host)}</small> : null;
}

/** Whether a link's own words already say where it goes: its host, letter by letter, or an address on it. */
export function saysHost(words: string, href: string): boolean {
  const said = words.trim().toLowerCase(), host = hostOf(href);
  return host !== '' && said.length <= 60 && (said === host || (hostOf(said) === host && said.includes(host)));
}
