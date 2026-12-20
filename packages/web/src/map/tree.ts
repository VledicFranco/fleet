// What becomes a node on the live map: each computer, its accounts under it, and under each account the sessions that
// run on it. A task is said once: on the session that works on it, or as a node of its own beside its computer while no
// live session does. When there is more than the room holds, work that needs nobody folds into a count, and what waits
// for the owner never does. Pure.
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { relTime } from '../kit/index.ts';
import { accountFlow, computerFlow, sessionFlow, taskFlow, worst, type Flow } from './layout.ts';

/** `place`: its account and computer in words (a fold has it too). The eye reads them along the edges; a screen reader has only this. */
export interface SessionItem { kind: 'session'; id: string; session: SessionInfo; task: TaskInfo | null; place: string; suggestions: number; flow: Flow }
export interface TaskItem { kind: 'task'; id: string; task: TaskInfo; flow: Flow }
/** `queued`: how many of its tasks wait for a worker. The others are getting theirs, or their result is being checked. */
export interface FoldItem { kind: 'fold'; id: string; group: string; open: boolean; place: string; busy: number; idle: number; tasks: number; queued: number; flow: Flow }
export type Item = SessionItem | TaskItem | FoldItem;
/** An account and what runs on it; `account` is null for what hangs straight from the computer (tasks without a worker). */
export interface Group { id: string; account: AccountInfo | null; flow: Flow; items: Item[] }
export interface Branch { node: NodeInfo; sessions: number; flow: Flow; groups: Group[] }

/**
 * How much the map says about each session, from most to least: a box with its last answer; one line each; quiet ones
 * folded into a count; working ones folded too.
 */
export const DENSITIES = ['boxes', 'rows', 'quiet-folded', 'work-folded'] as const;
export type Density = (typeof DENSITIES)[number];

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/**
 * `sessions` are the live workers (Lysica herself, logins and usage checks left out by the caller); `tasks` the active
 * ones. Computers and accounts stand by name and sessions by age, so nothing changes place because another one changed state.
 */
export function fleetTree(
  nodes: NodeInfo[], sessions: SessionInfo[], accounts: AccountInfo[], suggestions: ReadonlyMap<string, number>, tasks: TaskInfo[],
): Branch[] {
  const taskOf = new Map(tasks.flatMap((t) => (t.sessionId ? [[t.sessionId, t] as const] : [])));
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const live = new Set(sessions.map((s) => s.id));
  return [...nodes].sort(byName).map((node) => {
    const mine = sessions.filter((s) => s.nodeId === node.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((s): SessionItem => {
        const task = taskOf.get(s.id) ?? null;
        const n = suggestions.get(s.id) ?? 0;
        return { kind: 'session', id: `s-${s.id}`, session: s, task, suggestions: n, place: `on ${accountName.get(s.accountId) ?? 'an account no longer here'}, ${node.name}`, flow: worst([sessionFlow(s, n), ...(task ? [taskFlow(task)] : [])]) };
      });
    const loose = tasks.filter((t) => t.nodeId === node.id && !(t.sessionId && live.has(t.sessionId))).sort((a, b) => a.id - b.id)
      .map((t): TaskItem => ({ kind: 'task', id: `t-${t.id}`, task: t, flow: taskFlow(t) }));
    const groups = accounts.filter((a) => a.nodeId === node.id).sort(byName).map((account): Group => {
      const items = mine.filter((i) => i.session.accountId === account.id);
      return { id: `a-${account.id}`, account, flow: accountFlow(node, account, items.map((i) => i.flow)), items };
    });
    // A session whose account is gone still shows, straight from its computer.
    const known = new Set(groups.map((g) => g.account!.id));
    const rest: Item[] = [...mine.filter((i) => !known.has(i.session.accountId)), ...loose];
    if (rest.length) groups.push({ id: `r-${node.id}`, account: null, flow: 'idle', items: rest });
    return { node, sessions: mine.length, flow: computerFlow(node, [...mine, ...loose].map((i) => i.flow)), groups };
  });
}

/** One group with its quiet work (and at the last density its working sessions too) counted in one node, unless the owner opened it. */
function foldGroup(node: NodeInfo, g: Group, density: Density, open: ReadonlySet<string>): Group {
  const folds = (i: Item) => i.flow === 'idle' || i.flow === 'off' || (density === 'work-folded' && i.flow === 'busy');
  const away = g.items.filter(folds);
  if (away.length < 2) return g;
  const sessions = away.filter((i) => i.kind === 'session');
  const busy = sessions.filter((i) => i.flow === 'busy').length;
  const fold: FoldItem = {
    kind: 'fold', id: `f-${g.id}`, group: g.id, open: open.has(g.id), place: `on ${g.account ? `${g.account.name}, ` : ''}${node.name}`,
    busy, idle: sessions.length - busy, tasks: away.length - sessions.length,
    queued: away.filter((i) => i.kind === 'task' && i.task.status === 'queued').length, flow: worst(away.map((i) => i.flow)),
  };
  return { ...g, items: [...(fold.open ? g.items : g.items.filter((i) => !folds(i))), fold] };
}

export function atDensity(tree: Branch[], density: Density, open: ReadonlySet<string>): Branch[] {
  if (density === 'boxes' || density === 'rows') return tree;
  return tree.map((b) => ({ ...b, groups: b.groups.map((g) => foldGroup(b.node, g, density, open)) }));
}

/** An account's usage on its node: the words, how full the fuller of its two limits is, and how alarming that is. */
export interface UsageWords { text: string; pct: number | null; level: 'none' | 'ok' | 'high' | 'out' | 'login' }

/**
 * When an account is back, then which limit it spent: where the node is narrow, the limit is what gets cut. With both
 * spent the week is the one that keeps it out. The limit's own reset time comes first, then the words Claude Code's /usage
 * screen had for it (the day alone when they hold a date: there is no room for both). `depletedUntil` may be Fleet's guess
 * of an hour, which stays when the real time arrives later, so it comes last and names no limit.
 */
function outWords({ usage: u, depletedUntil: until }: AccountInfo): string {
  const limit = (u?.weekPct ?? 0) >= 100 ? { name: 'week', at: u!.weekResetsAt, text: u!.weekResetsText }
    : (u?.sessionPct ?? 0) >= 100 ? { name: '5 h', at: u!.sessionResetsAt, text: u!.sessionResetsText } : null;
  const ahead = (at: string | null | undefined): at is string => !!at && Date.parse(at) > Date.now();
  if (ahead(limit?.at)) return `back ${relTime(limit.at)} · ${limit.name}`;
  if (limit?.text) return `back ${limit.text.replace(/\s*\(.*\)$/, '').replace(/ at .*/, '')} · ${limit.name}`;
  return ahead(until) ? `out, back ${relTime(until)}` : 'out of usage';
}

export function accountUsage(a: AccountInfo): UsageWords {
  if (a.status === 'needs-login') return { text: 'needs login', pct: null, level: 'login' };
  if (a.status === 'unknown') return { text: 'checking its login', pct: null, level: 'none' };
  const week = a.usage?.weekPct ?? null, hours = a.usage?.sessionPct ?? null;
  if (a.status === 'depleted') {
    return { text: outWords(a), pct: 100, level: 'out' };
  }
  // The fuller one first: it is the one that stops the work, and the one kept when there is no room for both.
  const said = [{ name: 'week', used: week }, { name: '5 h', used: hours }].filter((l): l is { name: string; used: number } => l.used !== null)
    .sort((x, y) => y.used - x.used);
  if (!said.length) return { text: 'usage not checked yet', pct: null, level: 'none' };
  const pct = Math.min(100, Math.max(0, said[0].used));
  return { text: said.map((l) => `${l.name} ${Math.round(l.used)}%`).join(' · '), pct, level: pct >= 90 ? 'high' : 'ok' };
}
