// The release routes (ADR-006): what the hub runs and the rollout to the nodes, and a release of a commit, which the
// hub's keeper builds and canaries. The owner may release any commit of the keeper's repository. The supervisor may
// only when the owner has switched it on (checked here, and again by the release desk), and then only the release
// branch's tip (the keeper checks, since it holds the repository). Every request and every change of the switch is
// audited, a malformed request included.
import { validRef } from '@fleet/protocol';
import { SUPERVISOR_RELEASES, type Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import type { Router } from './router.ts';

export function releaseRoutes(r: Router, hub: Hub): void {
  r.route('GET', '/api/release', () => hub.releases.info());
  r.route('POST', '/api/release', async (c) => {
    const ref = typeof c.body.ref === 'string' ? c.body.ref.slice(0, 200) : null;
    try {
      if (c.actor !== 'human' && hub.db.setting(SUPERVISOR_RELEASES) !== 'true') throw new HttpError(403, 'the owner has not let the supervisor release (the switch is in the Computers panel)');
      if (!ref || !validRef(ref)) throw new HttpError(400, `not a branch, tag or commit: ${JSON.stringify(ref?.slice(0, 80) ?? null)}`);
      const out = await hub.releases.request(ref, c.actor);
      hub.audit(c.actor, 'release', {}, { ref, release: out.release, current: out.current });
      c.res.statusCode = 202;
      return out;
    } catch (e) {
      hub.audit(c.actor, 'release', {}, { ref, refused: e instanceof Error ? e.message : String(e), status: e instanceof HttpError ? e.status : 500 });
      throw e;
    }
  });
  r.route('POST', '/api/release/supervisor', (c) => {
    const allow = c.body.allow === true;
    const info = hub.releases.allowSupervisor(allow);
    hub.audit(c.actor, 'release.supervisor', {}, { allow });
    return info;
  }, true);
}
