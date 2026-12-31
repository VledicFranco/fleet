// Claude Code's `/usage` page, which stands in the place of the prompt box: whether it is there, the figures on it, and what it says where it was told to ask no more. Recorded from
// 2.1.341, and from 2.1.358 on 2026-12-31: that one is taller than a terminal of 36 rows, whose last lines, the footer among them, are then not drawn. So it is known by its head, the
// row of tabs; by its footer only where the head is not on the screen. The words of a page that loads for the first time, whose refresh failed, or that was limited beside its figures were
// never seen drawn: they are read out of the program (2.1.358), and looked for on any line of the page.

export interface ParsedUsage { sessionPct: number | null; sessionResetsText: string | null; weekPct: number | null; weekResetsText: string | null }

/** The page as it stands. */
export interface UsagePage {
  /** Null: the week's figure is not on it. */
  figures: ParsedUsage | null;
  /** It says that it still asks for them: the figures on it, if any, are the ones it had from before (seen a point lower than those that came a moment later). */
  loading: boolean;
  /** It says that it could not ask, or got a part alone: the figures on it, if any, can be from before, and it does not say from when. */
  older: boolean;
  /** It was told to ask no more for now; figures beside that are from before. `until`: the clock time it names («9:12am»), null where it names none. Never any other words of the page. */
  limited: { until: string | null } | null;
}

/**
 * Its head: tabs set well apart, Settings first and Usage one of them. Which one is open its colours alone say; another one's page is no place for a prompt either. (One with a marked
 * row, as Config can have, is not known here: that mark is taken for a conversation's, OUTSIDE. It was not recorded.)
 */
const TABS = /^\s*Settings {2,}(?:[\w-]+ {2,})*Usage(?: {2,}[\w-]+)*\s*$/;
/** What no line of the page is: one at the screen's very edge, or a marked one. Under such a row of tabs it says that a conversation, or what a dialog asks about, quotes it. */
const OUTSIDE = /^(?:\S|[\s│]*❯)/;
const WEEK = /Current week \(all models\)/, FOOT = /esc to close|to switch/;
const LOADING = /^\s*(?:\S )?(?:Refreshing usage|Loading usage data)…/m;
const OLDER = /last-known usage|couldn['’]t refresh|partial usage data/i;
const LIMITED = /The usage page is rate limited\b|\brate limited until\b|requests temporarily limited|limiting requests to the usage page/i;
/** (A cloud session's cost is asked for apart, and limited apart.) */
const NOT_USAGE = /Remote cost/;
/** The time, where nothing stands behind it that would make it another: a zone, a day. */
const LIMITED_UNTIL = /\brate limited until (\d{1,2}(?::[0-5]\d)?\s?[ap]m)\s*(?:[.)·]|$)/i;

/** The page, if it stands in these lines, those in the place of the prompt box; null: it does not. */
export function usagePage(text: string): UsagePage | null {
  const lines = text.split('\n'), head = lines.findLastIndex((l) => TABS.test(l)), under = lines.slice(head + 1);
  const headed = head >= 0 && under.some((l) => l.trim()) && !under.some((l) => OUTSIDE.test(l));
  if (!headed && !(WEEK.test(text) && FOOT.test(text))) return null;
  const own = headed ? under : lines, page = own.join('\n'), limited = own.find((l) => LIMITED.test(l) && !NOT_USAGE.test(l));
  return { figures: parseUsagePanel(page), loading: LOADING.test(page), older: OLDER.test(page), limited: limited === undefined ? null : { until: LIMITED_UNTIL.exec(limited)?.[1] ?? null } };
}

/** The figures on the page (RFC S-11). Null: the week's is not there. */
export function parseUsagePanel(text: string): ParsedUsage | null {
  if (!WEEK.test(text)) return null;
  const grab = (label: RegExp): { pct: number | null; resets: string | null } => {
    const lines = text.split('\n');
    const idx = lines.findIndex((l) => label.test(l));
    if (idx < 0) return { pct: null, resets: null };
    let pct: number | null = null;
    let resets: string | null = null;
    for (let i = idx + 1; i < Math.min(lines.length, idx + 5); i++) {
      const m = lines[i].match(/(\d{1,3})%\s*used/);
      if (m && pct === null) pct = Number(m[1]);
      const r = lines[i].match(/Resets\s+(.+?)(?:\s+·.*)?\s*$/); // («· day 3 of 7» is no part of when)
      if (r && resets === null) resets = r[1].trim();
      if (i > idx + 1 && /^\s*(Current|What's|Usage credits|Session)\b/.test(lines[i])) break;
    }
    return { pct, resets };
  };
  const week = grab(/^\s*Current week \(all models\)/);
  if (week.pct === null) return null;
  const sess = grab(/^\s*Current session\s*(?:·.*)?$/);
  return { sessionPct: sess.pct, sessionResetsText: sess.resets, weekPct: week.pct, weekResetsText: week.resets };
}

/** A clock time that is read as further off than this is over, or is none that was meant. */
const FURTHEST_MS = 12 * 3_600_000;

/**
 * When the time that such a page names is over («9:12am»: with no date and no zone, so by its computer's own clock), in ms since 1970: the next such time after `now`. The whole of its
 * minute counts, as it can be said within it. Null: no such time, or none within half a day.
 */
export function nextTime(said: string, now: number): number | null {
  const m = /^(\d{1,2})(?::([0-5]\d))?\s?([ap])m$/i.exec(said.trim()), hour = Number(m?.[1]);
  if (!m || hour < 1 || hour > 12) return null;
  const at = new Date(now);
  at.setHours((hour % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0), Number(m[2] ?? 0) + 1, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime() - now <= FURTHEST_MS ? at.getTime() : null;
}
