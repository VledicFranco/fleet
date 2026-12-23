// The page a login asks to open, read from the rows its terminal shows. What is in a terminal is only text, so an address
// becomes a button only where it can be nothing but Claude's own login. Pure: it is kept nowhere and sent nowhere (P-3).

const HOSTS = ['claude.ai', 'claude.com', 'anthropic.com'];
/** What an address is made of: a row of anything else ends it. */
const ADDRESS = /^[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/;

/** The address, whole again where the terminal's width broke it, or null: over https, on a host of theirs, the page that asks to let someone in. */
export function loginLink(rows: readonly string[]): string | null {
  for (let i = 0; i < rows.length; i++) {
    let text = /(?:^|\s)(https:\/\/\S+)\s*$/.exec(rows[i])?.[1];
    if (!text) continue;
    // It goes on in the next row while that is one piece of an address and no longer than the row above it.
    for (let n = i + 1; n < rows.length && ADDRESS.test(rows[n].trim()) && rows[n].trimEnd().length <= rows[n - 1].trimEnd().length; n++) text += rows[n].trim();
    if (isLogin(text)) return text;
  }
  return null;
}

function isLogin(text: string): boolean {
  if (!ADDRESS.test(text)) return false;
  let url: URL;
  try { url = new URL(text); } catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`)) && url.pathname.endsWith('/oauth/authorize');
}
