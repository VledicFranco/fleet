// Test support for work a restart of its computer cut (cuts.test.ts, cuts-bounds.test.ts): a real hub with a stand-in computer that says
// what was cut as it resumes its session, what that computer was asked to type, and what the session's log says of it.
import { closeAll, until, world } from './world.testkit.ts';

export type World = Awaited<ReturnType<typeof world>>;
export type Node = Awaited<ReturnType<World['node']>>;
export const ID = 's-n1', PENDING = 'rotation.pendingResumes';
export const cutWorld = (dir?: string, cfg = {}, more = {}) => world(dir, null, undefined, cfg, { cards: {}, cuts: true, ...more });
/** What the stand-in's session or its computer says, `ms` ago. */
export const says = (n: Node, kind: string, data: Record<string, unknown> = {}, sessionId = ID, ms = 0) => n.send({ t: 'event', event: { at: new Date(Date.now() - ms).toISOString(), kind, sessionId, data } });
export const cut = (n: Node, what: 'turn' | 'question' = 'turn', more: Record<string, unknown> = {}, ms = 0) => says(n, 'session.resumed', { reason: 'node-restart', cut: what, ...more }, ID, ms);
/** The session takes a prompt. */
export const takes = (n: Node, prompt: string) => says(n, 'hook.UserPromptSubmit', { prompt });
export const notes = (n: Node) => n.calls.filter((c) => c.method === 'session.note').map((c) => String(c.params.text));
export const log = (w: World, kind: string) => w.db.sessionEvents(ID, 500).filter((e) => e.kind === kind).map((e) => e.data);
/** Everything Fleet typed into the session, whichever way. */
export const typed = (n: Node) => n.calls.filter((c) => /^session\.(note|submit|input|interrupt)$/.test(c.method)).length;
export const kept = (w: World) => w.db.state('cuts', (v) => v as { phase: string; card?: string }).get(ID);
/** The time its note may wait is over. */
export const late = (w: World) => { const all = JSON.parse(w.db.setting(PENDING) ?? '{}') as Record<string, { until: number }>; all[ID].until = Date.now() - 1; w.db.setSetting(PENDING, JSON.stringify(all)); };
/** Cut once and sent on: the next cut is one too many. */
export const cutOnce = async (w: World, n: Node) => { const were = log(w, 'cut.resumed').length; cut(n); await until('it to go on', () => log(w, 'cut.resumed').length === were + 1); takes(n, notes(n).at(-1)!); await n.heard(); };
/** Cut twice: its card. */
export const cutTwice = async (w: World, n: Node) => { await cutOnce(w, n); cut(n); await until('the card', () => w.cards!.open().length === 1); return w.cards!.open()[0]; };
export async function run(f: (w: World, n: Node) => Promise<void>, o: { state?: 'idle' | 'busy' | 'spawning'; cfg?: object; more?: object; node?: object } = {}): Promise<void> {
  const w = await cutWorld(undefined, o.cfg, o.more);
  let n: Node | undefined;
  try { n = await w.node(o.state ?? 'idle', o.node); await f(w, n); } finally { await closeAll(() => n?.close(), () => w.done()); }
}
