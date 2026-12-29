// The RPCs the hub may call on a node (RpcMethods in @fleet/protocol). Each is validated against its schema, then
// handed to the part of the daemon that does it (a task's done-check to check.ts, read-only). An unknown method, or a refusal, comes back to the hub as an error.
import type { AccountInfo, Asked, NodeToHub, RpcMethod, RpcParams, SessionInfo, SpawnParams, WorkdirItem, WorktreeFate } from '@fleet/protocol';
import { RpcMethods } from '@fleet/protocol';
import type { SessionBrowsers } from '../browser/index.ts';
import { takePiece, typePictured, type ManagedSession } from '../session/index.ts';
import { WorktreeRefusal } from '../workdirs/index.ts';
import { checkFile } from './check.ts';

export interface RpcTarget {
  session(id: string): ManagedSession;
  spawn(p: SpawnParams): Promise<SessionInfo>;
  /** `worktree`: what becomes of the session's own worktree, once decided (N-7); it never rejects. */
  forget(id: string): { ok: true; worktree?: Promise<WorktreeFate> };
  handoff(p: RpcParams<'session.handoff'>): Promise<SessionInfo>;
  revive(p: RpcParams<'session.revive'>): Promise<SessionInfo>;
  createAccount(name: string, adoptConfigDir?: string): AccountInfo;
  loginAccount(id: string): Promise<SessionInfo>;
  refreshAccount(id: string): Promise<AccountInfo>;
  probeAccount(id: string): Promise<AccountInfo>;
  removeAccount(id: string): Promise<{ ok: true }>;
  readWith(id: string, text: string, model?: string): Promise<{ answer: string }>;
  workdirs(query: string): { dirs: string[]; items: WorkdirItem[] };
  resolveFolder(cwd: string): Promise<string>;
  /** The main checkout a worktree from that (resolved) folder would be made in, or why none can be (N-7); `given`: as the hub wrote it. */
  repositoryOf(cwd: string, given?: string): Promise<string>;
  update(release: string, drainMs?: number, humanActiveMs?: number): { started: boolean; reason?: string };
  /** The sessions' browsers (ADR-040): the owner's hold, and the page in front as text. */
  readonly browsers: Pick<SessionBrowsers, 'hold' | 'look'>;
}

/**
 * The answer to one hub RPC. Only `call` decides ok or not: the hub reads an error answer as "the node did nothing"
 * (hub errors.ts, unsent), so `flush` (session updates, sent before the answer so the hub sees them first) runs either
 * way and can never turn a success into an error; its failure goes to `onFlushError`. A worktree refused is told twice:
 * `error` in Fleet's words, and `ownerError` with git's own line, which the hub gives the owner alone (N-7, ADR-025).
 */
export type RpcAnswer = Extract<NodeToHub, { t: 'rpc.result' }>;

export async function rpcAnswer(id: number, call: () => Promise<unknown>, flush: () => void, onFlushError: (e: unknown) => void): Promise<RpcAnswer> {
  let answer: RpcAnswer;
  try {
    answer = { t: 'rpc.result', id, ok: true, result: await call() };
  } catch (e) {
    const owner = e instanceof WorktreeRefusal && e.forOwner !== e.message ? { ownerError: e.forOwner } : {};
    answer = { t: 'rpc.result', id, ok: false, error: e instanceof Error ? e.message : String(e), ...owner };
  }
  try { flush(); } catch (e) { onFlushError(e); }
  return answer;
}

/**
 * Sends every waiting session update now. Each entry leaves the map before its send, so a send that throws strands no
 * session (one left in the map with a cleared timer would never be scheduled again); those not reached keep their timers.
 */
export function flushUpdates(timers: Map<string, NodeJS.Timeout>, info: (id: string) => SessionInfo | undefined, send: (m: NodeToHub) => void): void {
  for (const [id, t] of [...timers]) {
    clearTimeout(t);
    timers.delete(id);
    const s = info(id);
    if (s) send({ t: 'session', session: s });
  }
}

export async function dispatchRpc(d: RpcTarget, method: RpcMethod, raw: unknown): Promise<unknown> {
  const schema = RpcMethods[method];
  if (!schema) throw new Error(`unknown method ${method}`);
  const p = schema.parse(raw) as Record<string, unknown> & { sessionId: string; accountId: string };
  // A reader's session holds other people's words and is nobody's to read or type into: it can only be ended.
  if ((method.startsWith('session.') || method.startsWith('browser.')) && method !== 'session.spawn' && method !== 'session.kill' && p.sessionId && d.session(p.sessionId).sealed) throw new Error('that session is Fleet\'s own reader: it cannot be opened');
  switch (method) {
    case 'session.spawn': return d.spawn(p as unknown as SpawnParams);
    case 'session.kill': { const s = d.session(p.sessionId); await s.stop(); return { ok: true }; }
    case 'session.forget': { const r = d.forget(p.sessionId); return r.worktree ? { ok: true, worktree: await r.worktree } : { ok: true }; }
    case 'session.trust': await d.session(p.sessionId).trustFolder(); return { ok: true };
    // The supervisor's keys go only where the screen lets them (session/hers.ts); any others, the owner's, at once.
    case 'session.input': { const s = d.session(p.sessionId); if (p.by === 'supervisor') await s.hers.type(String(p.data), p.asked as Asked | undefined); else s.write(String(p.data), { human: true }); return { ok: true }; }
    case 'session.submit': return d.session(p.sessionId).submit(String(p.text), { wait: p.wait !== false, hers: p.by === 'supervisor', ...(p.alone ? { alone: true } : {}) });
    case 'session.marked': { const s = d.session(p.sessionId), text = p.text, sentAt = Date.now() - Number(p.age); return typeof text === 'string' ? s.marks.once(String(p.mark), sentAt, () => s.submit(text)) : s.marks.became(String(p.mark), sentAt); }
    case 'session.picture': return takePiece(d.session(p.sessionId), p as unknown as RpcParams<'session.picture'>);
    case 'session.pictured': return typePictured(d.session(p.sessionId), p as unknown as RpcParams<'session.pictured'>);
    case 'session.note': return d.session(p.sessionId).submit(String(p.text), { emptyBox: true, wait: p.wait !== false, hers: p.by === 'supervisor', ...(p.alone ? { alone: true } : {}) });
    case 'session.interrupt': d.session(p.sessionId).interrupt(); return { ok: true };
    case 'session.answer': await d.session(p.sessionId).answerPermission(Number(p.choice), p.asked as Asked | undefined); return { ok: true };
    case 'session.resize': d.session(p.sessionId).resize(Number(p.cols), Number(p.rows)); return { ok: true };
    case 'session.snapshot': { const s = d.session(p.sessionId); return { sessionId: s.id, ...(await s.mirror.snapshot()) }; }
    case 'session.screen': return { text: await d.session(p.sessionId).screen(Boolean(p.scrollback)) };
    case 'browser.hold': return d.browsers.hold(d.session(p.sessionId).id, p.on === true);
    case 'browser.look': return d.browsers.look(d.session(p.sessionId).id);
    case 'session.handoff': return d.handoff(p as unknown as RpcParams<'session.handoff'>);
    case 'session.revive': return d.revive(p as unknown as RpcParams<'session.revive'>);
    case 'session.update': {
      const s = d.session(p.sessionId);
      const patch: Partial<SessionInfo> = {};
      if (typeof p.autoRotate === 'boolean') patch.autoRotate = p.autoRotate;
      if (p.grant === 'observe' || p.grant === 'drive') patch.grant = p.grant;
      s.set(patch);
      return s.info;
    }
    case 'account.create': return d.createAccount(String(p.name), typeof p.adoptConfigDir === 'string' ? p.adoptConfigDir : undefined);
    case 'account.login': return d.loginAccount(p.accountId);
    case 'account.refresh': return d.refreshAccount(p.accountId);
    case 'account.probe': return d.probeAccount(p.accountId);
    case 'account.remove': return d.removeAccount(p.accountId);
    case 'account.read': return d.readWith(p.accountId, String(p.text), typeof p.model === 'string' ? p.model : undefined);
    case 'workdirs.list': return d.workdirs(typeof p.query === 'string' ? p.query : '');
    case 'workdirs.resolve': {
      const cwd = await d.resolveFolder(String(p.cwd));
      return p.repository === true ? { cwd, repository: await d.repositoryOf(cwd, String(p.cwd)) } : { cwd };
    }
    case 'session.check': return checkFile(d.session(p.sessionId).info.cwd, String(p.path), typeof p.contains === 'string' ? p.contains : undefined, typeof p.since === 'string' ? p.since : undefined);
    case 'node.update': return d.update(String(p.release), typeof p.drainMs === 'number' ? p.drainMs : undefined, typeof p.humanActiveMs === 'number' ? p.humanActiveMs : undefined);
  }
  throw new Error(`unhandled ${method}`);
}
