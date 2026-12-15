// Harness library · `capability/`: authority as a set that only shrinks. A grant names the capabilities and the kinds of
// effect whoever holds it may use. A goal carries the grant it was given; a harness that takes the goal gets the
// intersection of that grant and what the harness itself declared, so solving a residual never carries more authority
// than the original request met with the receiver's own set. There is no operation here that widens a grant.
import { type Defs, EFFECTS, type EffectClass } from './define.ts';

export interface Grant {
  readonly capabilities: readonly string[];
  readonly effects: readonly EffectClass[];
}

export const NO_GRANT: Grant = { capabilities: [], effects: [] };

export const grant = (capabilities: readonly string[], effects: readonly EffectClass[] = ['read', 'model']): Grant => ({
  capabilities: [...new Set(capabilities)].sort(),
  effects: EFFECTS.filter((e) => effects.includes(e)),
});

/** What both grants allow: the only way two grants combine. */
export const intersect = (a: Grant, b: Grant): Grant => ({
  capabilities: a.capabilities.filter((c) => b.capabilities.includes(c)),
  effects: a.effects.filter((e) => b.effects.includes(e)),
});

/** Whether `inner` asks for nothing `outer` lacks. */
export const within = (inner: Grant, outer: Grant): boolean => inner.capabilities.every((c) => outer.capabilities.includes(c)) && inner.effects.every((e) => outer.effects.includes(e));

/** Whether a grant allows one capability's calls. */
export const allows = (g: Grant, capabilityName: string, effect: EffectClass): boolean => g.capabilities.includes(capabilityName) && g.effects.includes(effect);

/** The grant a table of capabilities amounts to: what a harness that names them declares. */
export const grantOf = (defs: Defs): Grant =>
  grant(
    Object.values(defs).map((d) => d.name),
    Object.values(defs).map((d) => d.effect),
  );
