// Lysica's persona (V-10, docs/spec.md «Lysica»): what the owner set, what stands for the rest, and what is wrong with the
// persona file; and the owner's change, checked and written to that same file. She may read it and never write it: a page
// she read could otherwise rewrite who she is for good.
import type { PersonaInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { builtInPersona, LYSICA_NAME, PersonaRefused } from '../lysica/index.ts';
import type { LysicaDeps } from './lysica.ts';
import type { Router } from './router.ts';

export function personaRoutes(r: Router, hub: Hub, deps: Pick<LysicaDeps, 'persona' | 'voice'>): void {
  const info = (): PersonaInfo => {
    const { persona, problem } = deps.persona?.read() ?? { persona: {}, problem: null };
    return { persona, builtIn: builtInPersona(persona.name ?? LYSICA_NAME, deps.voice), problem };
  };
  r.route('GET', '/api/lysica/persona', info);
  r.route('PUT', '/api/lysica/persona', (c) => {
    if (!deps.persona) throw new HttpError(503, 'this hub has no persona file');
    if (hub.handingOver) throw new HttpError(503, 'a new release is taking this hub over: try again in a moment');
    const was = info().persona;
    try { deps.persona.write(c.body.persona); } catch (e) {
      if (e instanceof PersonaRefused) throw new HttpError(400, e.message);
      console.error('[fleet-hub] the persona file could not be written:', e);
      throw new HttpError(500, `the persona file could not be written (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}); nothing changed`);
    }
    const now = info();
    // Both, so the audit can put back what was there before.
    hub.audit(c.actor, 'lysica.persona', {}, { persona: now.persona, was });
    return now;
  }, true);
}
