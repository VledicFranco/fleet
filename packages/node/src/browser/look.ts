// The page in front of a browser as text (`browser.look`, ADR-040 §7). A page that cannot be read is said in Fleet's own
// words, whatever the browser said of it: its error can quote the page, and an error is read outside the marks a page's
// words are kept in.
import type { RpcResults } from '@fleet/protocol';
import type { Tab } from './port.ts';

/** The longest text `browser.look` gives. */
export const LOOK_MAX = 20_000;
/** What `browser.look` says when the page could not be read. Fleet's own words: what the browser said of it may quote the page. */
export const LOOK_FAILED = 'the page in front could not be read as text now (it did not answer in time, or it closed): look again shortly';

/** What `tab`, the one in front of an open browser with `tabs` of them, holds; none: an open browser without a tab. */
export async function lookAt(tab: Tab | undefined, tabs: number): Promise<RpcResults['browser.look']> {
  if (!tab) return { open: true, tabs: 0 };
  let url: string, title: string, text: string;
  try {
    [title, text] = await Promise.all([tab.title().catch(() => ''), tab.text()]);
    url = tab.url();
    if (typeof text !== 'string' || typeof title !== 'string' || typeof url !== 'string') throw new Error('no text');
  } catch { throw new Error(LOOK_FAILED); }
  const cut = text.length > LOOK_MAX;
  return { open: true, url: url.slice(0, 2048), title: title.slice(0, 300), text: cut ? text.slice(0, LOOK_MAX) : text, ...(cut ? { cut: true } : {}), tabs };
}
