// The commander's persona (V-10, docs/spec.md «Lysica»): the personas the owner may choose (the built-in ones and their
// own), which one they chose, and what is wrong with the persona file; and the owner's changes (choose, save, remove),
// checked and written to that same file. She may read them and never change them: a page she read could otherwise
// rewrite who she is for good.
import type { PersonaChoice, PersonaInfo, PersonasInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { BUILT_INS, filled, isBuiltIn, PersonaRefused, type PersonaRead } from '../lysica/index.ts';
import type { LysicaDeps } from './lysica.ts';
import type { Router } from './router.ts';

const NO_FILE: PersonaRead = { persona: {}, problem: null, chosen: null, id: 'lysica', base: 'lysica', own: {}, saved: [] };

export function personaRoutes(r: Router, hub: Hub, deps: Pick<LysicaDeps, 'persona' | 'voice'>): void {
  const read = (): PersonaRead => deps.persona?.read() ?? NO_FILE;
  const choices = (p: PersonaRead): PersonasInfo => {
    const builtIns = BUILT_INS.map((id): PersonaChoice => ({ id, builtIn: true, base: id, look: id, ...filled(id, {}, deps.voice), own: {} }));
    const saved = p.saved.map(({ id, base, ...own }): PersonaChoice => {
      const b = isBuiltIn(base) ? base : 'lysica';
      return { id, builtIn: false, base: b, look: b, ...filled(b, own, deps.voice), own };
    });
    // In force yet not among them (a newer release's, or one of a file this release cannot use): listed as she is, and
    // as nobody's to change here (built-in), so the page names and pictures her right.
    const listed = [...builtIns, ...saved].some((c) => c.id === p.id);
    const kept: PersonaChoice[] = listed ? [] : [{ id: p.id, builtIn: true, base: p.base, look: p.base, ...filled('lysica', p.persona, deps.voice), own: p.own }];
    return { chosen: p.chosen, inForce: p.id, personas: [...builtIns, ...saved, ...kept], problem: p.problem };
  };
  /** A change to the file: refused with the status that says why, a file that cannot be written as 500, nothing changed. */
  const change = (f: () => PersonaRead): PersonasInfo => {
    if (!deps.persona) throw new HttpError(503, 'this hub has no persona file');
    if (hub.handingOver) throw new HttpError(503, 'a new release is taking this hub over: try again in a moment');
    // Audited there, with what it replaced: so is an edit of the file by hand, which no route sees.
    try { return choices(f()); } catch (e) {
      if (e instanceof PersonaRefused) throw new HttpError(e.status, e.message);
      if (!(e as NodeJS.ErrnoException).syscall) throw e; // not the file's: it may have been written
      console.error('[fleet-hub] the persona file could not be written:', e);
      throw new HttpError(500, `the persona file could not be written (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}); nothing changed`);
    }
  };
  const id = (v: unknown): string => {
    if (typeof v !== 'string' || !v) throw new HttpError(400, 'id is the id of a persona');
    return v;
  };
  const file = () => deps.persona!;

  r.route('GET', '/api/lysica/persona', (): PersonaInfo => {
    const p = read();
    return { persona: p.own, builtIn: filled(p.base, {}, deps.voice), problem: p.problem };
  });
  r.route('GET', '/api/lysica/personas', () => choices(read()));
  r.route('POST', '/api/lysica/personas/choose', (c) => change(() => file().choose(id(c.body.id), c.actor)), true);
  r.route('POST', '/api/lysica/personas', (c) => {
    let savedId = '';
    const out = change(() => { const s = file().save(c.body.persona, c.actor, { choose: c.body.choose === true }); savedId = s.savedId; return s; });
    return { ...out, id: savedId };
  }, true);
  r.route('PUT', '/api/lysica/personas/:id', (c) => change(() => file().save(c.body.persona, c.actor, { id: c.params[0] })), true);
  r.route('DELETE', '/api/lysica/personas/:id', (c) => change(() => file().remove(c.params[0], c.actor)), true);
}
