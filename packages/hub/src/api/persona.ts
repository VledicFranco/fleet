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
    // Audited there, with what it replaced: so is an edit of the file by hand, which no route sees.
    try { deps.persona.write(c.body.persona, c.actor); } catch (e) {
      if (e instanceof PersonaRefused) throw new HttpError(400, e.message);
      if (!(e as NodeJS.ErrnoException).syscall) throw e; // not the file's: it may have been written
      console.error('[fleet-hub] the persona file could not be written:', e);
      throw new HttpError(500, `the persona file could not be written (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}); nothing changed`);
    }
    return info();
  }, true);
}
