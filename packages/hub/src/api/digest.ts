// The digest's route (A-17): where things stand, built from Fleet's records, for her tool (`fleet_digest`) and for the
// owner to see what she is told. Her reading it is counted on her conversation, as kept facts are (memory.ts). The one
// she gets at the start of a conversation goes over her computer's link instead (digest/digest.ts).
import type { Digest } from '../digest/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { recordMemoryRead } from './common.ts';
import type { Router } from './router.ts';

export function digestRoutes(r: Router, hub: Hub, digest: Digest | null): void {
  r.route('GET', '/api/lysica/digest', (c) => {
    if (!digest) throw new HttpError(503, 'this hub builds no digest');
    const { text, floor } = digest.build();
    if (c.actor === 'supervisor') recordMemoryRead(hub, floor);
    return { text };
  });
}
