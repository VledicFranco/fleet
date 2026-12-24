// What failed, what was refused and which of her own tools Lysica used, in numbers by day (O-4), so that she can say what goes
// wrong in Fleet without an outside service. States only (STATES_ONLY_TOOLS): numbers under names Fleet or Claude Code gave, each
// checked here. A computer names the tools she used and some of what failed, so of those only what is known by that name is shown,
// and the rest counts as `other`: its form alone would let a slug of somebody's words through. What a newer hub adds is not passed on.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { askedTool, COUNTED_CALLERS, COUNTED_DAYS, COUNTED_NAMES, COUNTED_OTHER, countedName, type Counted, type CountedDay } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { offers, registrar } from './register.ts';

/** How Claude Code names a tool of this server (main.ts). */
const OURS = 'mcp__fleet__';

const day = (v: unknown): string | null => (typeof v === 'string' && COUNTED_NAMES.day.test(v) ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** `rows` with those under one name (`other`) added up, and the most first again. */
function added<T extends Record<string, string | number>>(rows: readonly T[], name: keyof T): T[] {
  const all = new Map<unknown, T>(), times = (r: T) => Object.values(r).reduce<number>((n, v) => (typeof v === 'number' ? n + v : n), 0);
  for (const r of rows) {
    const was = all.get(r[name]);
    all.set(r[name], was ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? v + Number(was[k]) : v])) as T : r);
  }
  return [...all.values()].sort((a, b) => times(b) - times(a));
}

/** `tool`: a tool's name as she may read it. */
const shown = (d: CountedDay, tool: (said: string) => string) => ({
  day: day(d.day),
  calls: d.calls.map((c) => ({
    feature: countedName('feature', c.feature), route: countedName('route', c.route),
    by: COUNTED_CALLERS.find((k) => k === c.caller) ?? COUNTED_OTHER, refused: count(c.refused), failed: count(c.failed),
  })),
  failures: added(d.failures.map((f) => ({ kind: countedName('kind', f.kind), times: count(f.times) })), 'kind'),
  yourTools: added(d.tools.map((t) => ({ tool: tool(t.tool), done: count(t.done), failed: count(t.failed) })), 'tool'),
});

export function registerObserveTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);
  /** One of Claude Code's own tools (`askedTool`'s list) or of this server's. */
  const known = (said: string): string => {
    const name = countedName('tool', said);
    const ours = name.startsWith(OURS) && offers(server).has(name.slice(OURS.length));
    return ours || askedTool(name) === name ? name : COUNTED_OTHER;
  };

  tool('fleet_counts', 'What failed in Fleet, what it refused and which tools you used, in numbers by day, the newest day first. Look here when the owner asks what goes wrong or how often, and before you say that something fails often or never. '
    + 'calls: requests the hub answered with an error, by feature, route and who asked (by: human is the owner or their page, supervisor you, system a session with its vault token, nobody a caller with no credential). refused: turned down, which is mostly Fleet working as it should (not allowed, not found, or a part that is off or busy); failed: a fault. '
    + 'The refused of POST /api/sessions/:id/prompt hold also the owner\'s messages of which nobody can tell whether they arrived: a computer that takes such a message and never answers shows there, not under failed. '
    + 'none, as a feature and a route, is an address Fleet does not have; the page\'s own login is a route of no feature. '
    + 'failures: things Fleet tried by itself and could not do, by kind. yourTools: your own tool calls, by how they ended. '
    + 'other, in any list, is what has no name Fleet knows now (it can be another server\'s tool, or one of a plugin that is not connected), and every new name past the 200 a day\'s list holds. '
    + 'A tool of yours that the hub refused is in calls and in yourTools too: never add the two up. '
    + 'today is still going on. since is the first day anything was counted (null: nothing was yet): of a day before it nothing is known, which is not that nothing failed. The numbers hold no reason and no words: for one failure, look at what it was about.', {
    days: z.number().int().min(1).max(COUNTED_DAYS).optional().describe(`how many days, 1 to ${COUNTED_DAYS}; default 7. Ask for few: each day is a list`),
    until: z.string().regex(COUNTED_NAMES.day).optional().describe('the last of them, such as 2026-12-24; default: today, where the owner is'),
  }, async (a) => {
    const asked = new URLSearchParams({ ...(a.days === undefined ? {} : { days: String(a.days) }), ...(a.until === undefined ? {} : { until: a.until }) }).toString();
    let counted: Counted;
    try { counted = (await c.call<Counted>('GET', `/api/observe${asked && `?${asked}`}`)).data; } catch (e) {
      if (e instanceof Error && /^404:/.test(e.message)) throw new Error('this hub counts nothing yet (it runs an older release)');
      throw e;
    }
    // On one line: ninety days of it are long enough.
    return JSON.stringify({ today: day(counted.today), since: day(counted.since), days: counted.days.map((d) => shown(d, known)) });
  });
}
