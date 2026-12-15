// Harness library · `topology/`: what a harness says about itself, in a form code can check. A declaration is its place
// on the map (the regions it claims), what it may touch (a grant, derived from the capabilities it names, so the two
// cannot drift), who chooses its content (code or a model) and the lowest integrity it accepts as input. A declaration
// is a claim, not a proof: the routing treats it as a filter and a prior, and what the harness then does moves the
// estimate (competence.ts). Its digest is pinned, so a harness that changes what it says about itself after it was
// approved no longer matches. The research behind it: a self-description edited after approval is a known attack, and
// declared capability alone routed worse than measured success.
import type { HarnessId } from '../base/index.ts';
import { isWord, sha256Hex } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import type { Grant } from '../capability/index.ts';
import { inTaxonomy, type Region, type Taxonomy } from './taxonomy.ts';

/** Who chooses what the harness writes: deployment code, or a model reading its inputs. */
export type Author = 'code' | 'model';

export interface Declaration {
  readonly id: HarnessId;
  /** Changes when the harness's behaviour does: a prompt, a rule, a model. Part of the pin. */
  readonly version: string;
  /** One sentence: what it is for. Read by a person, and by the similarity fallback. */
  readonly summary: string;
  readonly regions: readonly Region[];
  /** The capabilities and effects it may use: derived from the capabilities it names. */
  readonly grant: Grant;
  /** The capabilities it cannot work without, by name: a goal whose grant lacks one is not sent to it. */
  readonly needs: readonly string[];
  readonly author: Author;
  /** The lowest integrity it accepts in what it is shown: facts below it are withheld from its view. */
  readonly floor: Integrity;
  /** Words a goal in its field tends to carry, for a goal that names no region. */
  readonly understands: readonly string[];
}

/** A declaration's digest: what a deployment pins once a person has read it. */
export const pinOf = (d: Declaration): Promise<string> =>
  sha256Hex({ id: d.id, version: d.version, summary: d.summary, regions: d.regions, grant: d.grant, needs: d.needs, author: d.author, floor: d.floor, understands: d.understands });

/** What is wrong with a declaration on a given map, in words; none when it is sound. */
export function declarationErrors(d: Declaration, t: Taxonomy): string[] {
  const errors: string[] = [];
  if (!isWord(d.id)) errors.push(`harness id «${d.id}» is not a closed word`);
  if (d.regions.length === 0) errors.push(`${d.id} declares no region`);
  for (const r of d.regions) if (!inTaxonomy(r, t)) errors.push(`${d.id} declares «${r.skill}@${r.domain}», which is not on the map`);
  return errors;
}

/** The harnesses whose declaration no longer matches its pin, or has none: each is a harness nobody approved as it now reads. */
export async function unpinned(declarations: readonly Declaration[], pins: Readonly<Record<HarnessId, string>>): Promise<HarnessId[]> {
  const out: HarnessId[] = [];
  for (const d of declarations) if (pins[d.id] !== (await pinOf(d))) out.push(d.id);
  return out;
}
