// The owner starts a worker that ended again, in the same conversation on the same account (H-10): the way back from one a standing rule
// ended, or from any stop. What ran beside it is not brought back. Its computer refuses what it cannot start (its account logged out, no
// room); what only the hub knows is refused here: another writer in its folder, a browser profile no longer the session's to open.
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { TaskRunner } from '../tasks/index.ts';
import { mustSession, refs } from './common.ts';
import type { Router } from './router.ts';

export function startAgainRoute(r: Router, hub: Hub, tasks: TaskRunner | null): void {
  r.route('POST', '/api/sessions/:id/start-again', async (c): Promise<SessionInfo> => {
    const s = mustSession(hub, c.params[0]);
    if (s.role !== 'worker') throw new HttpError(400, `a ${s.role} session is not started again from here`);
    if (s.state !== 'exited') throw new HttpError(409, 'it runs already');
    const closed = hub.relaunchRefused(s, c.actor);
    if (closed) throw new HttpError(closed.status, closed.error);
    const busy = tasks?.folders.folderBusy(s.nodeId, s.cwd, s.id);
    if (busy) throw new HttpError(409, busy);
    const back = await hub.rpc(s.nodeId, 'session.revive', { sessionId: s.id }, 60_000);
    hub.audit(c.actor, 'start-again', refs(back));
    return back;
  }, true);
}
