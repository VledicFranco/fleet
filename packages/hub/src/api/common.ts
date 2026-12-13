// What every route file needs: look up a session or an account (404 when there is none), a required string field
// (400), a list's `?limit=`, the references an audit entry carries, and arbitration of supervisor writes
// (rules/arbitration.ts) turned into the API's answer.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { arbitrate } from '../rules/index.ts';
import type { Ctx } from './router.ts';

export function mustSession(hub: Hub, id: string): SessionInfo {
  const s = hub.sessions.get(id);
  if (!s) throw new HttpError(404, 'no such session');
  return s;
}

export function mustAccount(hub: Hub, id: string): AccountInfo {
  const a = hub.accounts.get(id);
  if (!a) throw new HttpError(404, 'no such account');
  return a;
}

export const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });

export function str(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v) throw new HttpError(400, `${name} is required`);
  return v;
}

/**
 * A list's `?limit=`: a positive whole number (a fraction is rounded down), else `fallback`. SQLite refuses NaN or 2.5
 * as a LIMIT (a 500) and reads a negative one as no limit at all.
 */
export function limitParam(c: Ctx, fallback: number): number {
  const n = Math.floor(Number(c.url.searchParams.get('limit') ?? fallback));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** The owner's setting: the supervisor (Lysica) drives every worker session without a per-session grant (ADR-005). */
export const DRIVE_ALL = 'supervisor.driveAll';

/** Arbitration for supervisor writes (RFC §4.2/§4.5). Returns 'suggest' when the prompt should become a suggestion. */
export function guard(hub: Hub, c: Ctx, s: SessionInfo, op: 'prompt' | 'act'): 'ok' | 'suggest' {
  const a = arbitrate(c.actor, s, hub.humanIsActive(s.id), op, hub.db.setting(DRIVE_ALL) === 'true');
  if (a.verdict === 'refuse') throw new HttpError(a.status, a.reason);
  return a.verdict;
}
