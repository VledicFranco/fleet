// Harness library · `topology/`: the map a deployment draws of its own work. A region is one kind of thing to do
// (a skill) in one part of the business (a domain); both come from closed lists the deployment writes, so two harnesses
// that say «pipeline» mean the same place and a goal can be sent by name. Domains nest by dots (`crm.deals` is inside
// `crm`): a harness that declares the outer one covers the inner ones. The research behind it: no agent-description
// format in use has a shared vocabulary, and the registries that route well classify into a closed two-axis taxonomy
// before anything is ranked.
import { isWord } from '../base/index.ts';

export interface Taxonomy {
  /** What can be done: `lookup`, `compute`, `explain`, `draft`, `extract`, `verify`, `act`. */
  readonly skills: readonly string[];
  /** Where: dotted names, outermost first (`crm`, `crm.deals`, `crm.deals.stages`). */
  readonly domains: readonly string[];
}

export interface Region {
  skill: string;
  domain: string;
}

/** Any skill, or the whole map: what a general harness declares. */
export const ANY = '*';

export const regionKey = (r: Region): string => `${r.skill}@${r.domain}`;

export const region = (skill: string, domain: string): Region => ({ skill, domain });

/** Whether `inner` is `outer` or inside it. */
export const inside = (inner: string, outer: string): boolean => outer === ANY || inner === outer || inner.startsWith(`${outer}.`);

/** Whether a declared region covers a goal's: the same skill (or any), and the goal's domain inside the declared one. */
export const covers = (declared: Region, goal: Region): boolean => (declared.skill === ANY || declared.skill === goal.skill) && inside(goal.domain, declared.domain);

/** How closely a declared region fits a goal's: 0 when it does not cover it, more for the deeper match (a specialist over a generalist). */
export function fit(declared: Region, goal: Region): number {
  if (!covers(declared, goal)) return 0;
  const depth = declared.domain === ANY ? 0 : declared.domain.split('.').length;
  return 1 + depth * 2 + (declared.skill === ANY ? 0 : 1);
}

/** What is wrong with a taxonomy, in words; none when it is sound. */
export function taxonomyErrors(t: Taxonomy): string[] {
  const errors: string[] = [];
  const dup = (list: readonly string[], what: string): void => {
    const seen = new Set<string>();
    for (const x of list) {
      if (!isWord(x)) errors.push(`${what} «${x}» is not a closed word`);
      if (seen.has(x)) errors.push(`${what} «${x}» is listed twice`);
      seen.add(x);
    }
  };
  dup(t.skills, 'skill');
  dup(t.domains, 'domain');
  for (const d of t.domains) {
    const parent = d.includes('.') ? d.slice(0, d.lastIndexOf('.')) : null;
    if (parent !== null && !t.domains.includes(parent)) errors.push(`domain «${d}» has no parent «${parent}»`);
  }
  return errors;
}

/** Whether a region names a skill and a domain of the taxonomy (or the wildcard). */
export const inTaxonomy = (r: Region, t: Taxonomy): boolean => (r.skill === ANY || t.skills.includes(r.skill)) && (r.domain === ANY || t.domains.includes(r.domain));

/** Every region of the map a goal can name: each skill in each domain that has no domain inside it. */
export function leaves(t: Taxonomy): Region[] {
  const leafDomains = t.domains.filter((d) => !t.domains.some((other) => other.startsWith(`${d}.`)));
  return leafDomains.flatMap((domain) => t.skills.map((skill) => ({ skill, domain })));
}
