// Test support for the measure's tests (measure.test.ts, measure-cards.test.ts): calls as the owner or anyone else, a
// watch whose clock is moved by hand (its timer is an hour away: a test looks itself), and a permission asked.
import type { SessionInfo } from '@fleet/protocol';
import { MeasureWatch } from '../measure/index.ts';
import { owner, type world } from './world.testkit.ts';

export type World = Awaited<ReturnType<typeof world>>;
export const call = async (w: World, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
  const { base, cookie } = await owner(w);
  const res = await fetch(`http://${base}${path}`, { method, headers: { ...(headers ?? { cookie }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as { thisWeek: string; weeks: Array<{ week: string; since: string; seconds: number; cards: number; acts: number }> } };
};
/** A watch on `w` with a clock moved by hand. */
export const watching = (w: World) => {
  const clock = { t: Date.now() };
  const m = new MeasureWatch(w.hub, { tickMs: 3_600_000, now: () => clock.t });
  m.start();
  const week = () => m.book.weeks()[0] ?? { cards: 0, acts: 0 };
  return { m, week, cards: () => week().cards, later: (ms: number) => { clock.t += ms; m.look(); } };
};
/** Claude Code asks for a permission: the hook's event, then the session's new state, as a computer sends them. */
export const request = (n: Awaited<ReturnType<World['node']>>, summary: string, sessionId = 's-n1') => {
  n.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId, accountId: null, kind: 'hook.PermissionRequest', actor: 'system', data: { tool: 'Bash', input: summary } } });
  n.session('awaiting-permission', asks(summary));
};
export const asks = (summary: string): Partial<SessionInfo> => ({ pendingPermission: { tool: 'Bash', summary } });
