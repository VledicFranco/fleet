// The page a login asks to open, read from the rows its terminal shows. What is in a terminal is only text, so an address
// becomes a button only where it can be nothing but Claude's own login. Pure: it is kept nowhere and sent nowhere (P-3).

/**
 * The hosts of that page, and no others of theirs. A claude.ai account signs in at claude.com, which goes on to claude.ai; a
 * Console account at platform.claude.com (https://code.claude.com/docs/en/network-config, «Network access requirements»,
 * read 2026-12-23).
 */
const HOSTS = ['claude.ai', 'claude.com', 'platform.claude.com'];
/** What an address is made of: a row of anything else ends it. */
const ADDRESS = /^[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/;

/**
 * The address, whole again where the terminal's width broke it, or null: over https, on a host of theirs, the page that asks to
 * let someone in. `seen`: the first row in sight; those before it went off the top, and count only for an address that ends
 * in sight. Of two it is the lower one, which was asked for last.
 */
export function loginLink(rows: readonly string[], seen = 0): string | null {
  let found: string | null = null;
  for (let i = 0; i < rows.length; i++) {
    let text = /(?:^|\s)(https:\/\/\S+)\s*$/.exec(rows[i])?.[1];
    if (!text) continue;
    // It goes on in the next row while that is one piece of an address, does not begin another and is no longer than the row above it.
    let n = i + 1;
    for (; n < rows.length && ADDRESS.test(rows[n].trim()) && !rows[n].trim().startsWith('https://') && rows[n].trimEnd().length <= rows[n - 1].trimEnd().length; n++) text += rows[n].trim();
    if (n > seen && isLogin(text)) found = text;
  }
  return found;
}

function isLogin(text: string): boolean {
  if (!ADDRESS.test(text)) return false;
  let url: URL;
  try { url = new URL(text); } catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && HOSTS.includes(url.hostname) && url.pathname.endsWith('/oauth/authorize');
}
