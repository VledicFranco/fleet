// The owner starts a worker that ended again, in the same conversation on the same account (H-10): the way back from one a standing rule
// ended, or from any stop. What ran beside it is not brought back. Its computer refuses what it cannot start (its account logged out, no
// room, its browser profile in use); what only the hub knows is refused here, as for a new session of the owner's: a task at work in its
// folder. Other workers there are no reason: they stood beside it before it ended. Sent twice with its mark it is started once (answers.ts).
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { TaskRunner } from '../tasks/index.ts';
import { Answers } from './answers.ts';
import { mustSession, refs } from './common.ts';
import type { Router } from './router.ts';

export function startAgainRoute(r: Router, hub: Hub, tasks: TaskRunner | null): void {
  const answers = new Answers(hub);
  r.route('POST', '/api/sessions/:id/start-again', (c) => answers.once(c, async (): Promise<SessionInfo> => {
    const s = mustSession(hub, c.params[0]);
    if (s.role !== 'worker') throw new HttpError(400, `a ${s.role} session is not started again from here`);
    if (s.state !== 'exited') throw new HttpError(409, 'it runs already');
    const task = tasks?.folders.taskIn(s.nodeId, s.cwd);
    if (task) throw new HttpError(409, `task ${task.id} is working in that folder`);
    // Told once it is known, as a stop is; one that was refused, or that nobody answered for, too.
    try {
      const back = await hub.rpc(s.nodeId, 'session.revive', { sessionId: s.id }, 60_000);
      hub.audit(c.actor, 'start-again', refs(back));
      return back;
    } catch (e) {
      hub.audit(c.actor, 'start-again', refs(s), { failed: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }, () => mustSession(hub, c.params[0])), true);
}
