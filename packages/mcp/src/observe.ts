// What failed, what was refused and which of her own tools Lysica used, in numbers by day (O-4), so that she can say what goes
// wrong in Fleet without an outside service. States only (STATES_ONLY_TOOLS): numbers under names Fleet or Claude Code gave, each
// checked here. A computer names the tools she used and some of what failed, so of those only what is known by that name is shown,
// and the rest counts as `other`: its form alone would let a slug of somebody's words through. What a newer hub adds is not passed on.
// Beside them how the owner's computers hold up (O-19), under the names the fleet has for them and for its sessions: one it no longer
// has is left out, so no id that a computer made up gets through.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  asIdentifier, askedTool, COUNTED_CALLERS, COUNTED_DAYS, COUNTED_NAMES, COUNTED_OTHER, countedName, KeysTook, NAME_SHOWN_MAX,
  type Counted, type CountedDay, type FleetHealth, type FleetState, type HealthDay,
} from '@fleet/protocol';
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

const moment = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) ? v : null);
const took = (v: unknown): KeysTook | null => KeysTook.safeParse(v).data ?? null;

/** A day of the computers as she may read it, under the names `fleet` has. */
const held = (d: HealthDay, { nodes, sessions }: FleetState) => ({
  day: day(d.day), toPage: took(d.toPage),
  computers: d.computers.flatMap((k) => nodes.filter((n) => n.id === k.nodeId)
    .map((n) => ({ computer: n.name, drops: count(k.drops), awaySec: count(k.awaySec), toComputer: took(k.toComputer) }))),
  sessions: d.sessions.flatMap((k) => sessions.filter((s) => s.id === k.sessionId && s.nodeId === k.nodeId)
    .map((s) => ({ session: s.id, name: asIdentifier(s.name, NAME_SHOWN_MAX), computer: nodes.find((n) => n.id === s.nodeId)?.name ?? null, toComputer: took(k.toComputer), toPage: took(k.toPage) }))),
});

/** The days a call asks for. */
const DAYS = {
  days: z.number().int().min(1).max(COUNTED_DAYS).optional().describe(`how many days, 1 to ${COUNTED_DAYS}; default 7. Ask for few: each day is a list`),
  until: z.string().regex(COUNTED_NAMES.day).optional().describe('the last of them, such as 2026-12-24; default: today, where the owner is'),
};

export function registerObserveTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);
  /** What `route` answers for those days; `none`: what it says where the hub is from before it. */
  const asked = async <T>(route: string, a: { days?: number; until?: string }, none: string): Promise<T> => {
    const days = new URLSearchParams({ ...(a.days === undefined ? {} : { days: String(a.days) }), ...(a.until === undefined ? {} : { until: a.until }) }).toString();
    try { return (await c.call<T>('GET', `${route}${days && `?${days}`}`)).data; } catch (e) {
      if (e instanceof Error && /^404:/.test(e.message)) throw new Error(`${none} (it runs an older release)`);
      throw e;
    }
  };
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
    + 'today is still going on. since is the first day anything was counted (null: nothing was yet): of a day before it nothing is known, which is not that nothing failed. The numbers hold no reason and no words: for one failure, look at what it was about.', DAYS, async (a) => {
    const counted = await asked<Counted>('/api/observe', a, 'this hub counts nothing yet');
    // On one line: ninety days of it are long enough.
    return JSON.stringify({ today: day(counted.today), since: day(counted.since), days: counted.days.map((d) => shown(d, known)) });
  });

  // Claude Code cuts a description past 2,048 characters: what is said last would go first.
  tool('fleet_health', 'Which computer keeps dropping out or answers slowly, since when and how often, and whether it is that computer or the owner\'s own line, by day, the newest first. Look here when the owner says that a computer goes away or that typing is slow. '
    + 'now: each computer, linked or away and since when (null: not known; a release of Fleet links them all anew, so a fresh time is no sign of trouble), and answersMs, how long it takes to answer right now (null while online: linked but silent, likely asleep). '
    + 'drops: how often it went away with no release of Fleet and no stop of the hub as the reason. awaySec: for how long, added once it is back; a drop the hub learned of only as the computer dialled again adds none. '
    + 'One drop of hours is a computer put to sleep, many of seconds a bad line; the same drops on every computer mean that the hub\'s own computer slept or lost its line. '
    + 'toComputer and toPage: how long the owner\'s keys in a session\'s terminal took (keys only, no messages) from the hub to that computer, and from the hub to the page they were typed on, each there and back. '
    + 'halfMs and mostMs: half of them, and 19 of 20, took at most that. slowPct: the share over 100 ms. few: under 20 keys, so say that it is little to go by. '
    + 'A day\'s own toPage is the owner\'s line over all sessions, also those that are gone. toPage slow and toComputer quick: the owner\'s line, not the computer. '
    + 'Both quick and it still feels slow: Claude\'s drawing, so look at that computer\'s memory and CPU in fleet_status. '
    + 'A computer that is not in a day had no drop and no key then. Of a day before since (null: nothing was counted yet), or one that is not listed, nothing is known.', DAYS, async (a) => {
    const [health, fleet] = await Promise.all([asked<FleetHealth>('/api/observe/health', a, 'this hub keeps no health yet'), c.fleet()]);
    const now = health.now.flatMap((k) => fleet.nodes.filter((n) => n.id === k.nodeId)
      .map((n) => ({ computer: n.name, online: k.online === true, since: moment(k.since), answersMs: typeof k.answersMs === 'number' ? k.answersMs : null })));
    return JSON.stringify({ today: day(health.today), since: day(health.since), now, days: health.days.map((d) => held(d, fleet)) });
  });
}
