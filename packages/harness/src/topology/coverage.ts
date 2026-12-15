// Harness library · `topology/`: what the map says before anything runs. With every harness's declaration and the
// taxonomy, code can answer three questions a prompt cannot: which regions nobody claims (a goal sent there has no
// taker), which regions several claim (where the ranking decides), and which harness a goal with no region most
// resembles (a fallback by shared words, used only when the goal names no place).
import type { HarnessId } from '../base/index.ts';
import type { Declaration } from './declare.ts';
import { covers, fit, leaves, type Region, regionKey, type Taxonomy } from './taxonomy.ts';

export interface Coverage {
  /** Regions of the map no harness claims. */
  gaps: Region[];
  /** Regions more than one harness claims, with who. */
  shared: { region: Region; harnesses: HarnessId[] }[];
  /** Every region with its claimants. */
  byRegion: Record<string, HarnessId[]>;
}

export function coverage(declarations: readonly Declaration[], taxonomy: Taxonomy): Coverage {
  const gaps: Region[] = [];
  const shared: Coverage['shared'] = [];
  const byRegion: Record<string, HarnessId[]> = {};
  for (const r of leaves(taxonomy)) {
    const harnesses = declarations.filter((d) => d.regions.some((own) => covers(own, r))).map((d) => d.id);
    byRegion[regionKey(r)] = harnesses;
    if (harnesses.length === 0) gaps.push(r);
    else if (harnesses.length > 1) shared.push({ region: r, harnesses });
  }
  return { gaps, shared, byRegion };
}

/** How well a declaration fits a goal's region: its best region's fit, 0 when none covers it. */
export const fitOf = (d: Declaration, goal: Region): number => d.regions.reduce((best, own) => Math.max(best, fit(own, goal)), 0);

const STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'in',
  'for',
  'and',
  'or',
  'is',
  'el',
  'la',
  'los',
  'las',
  'de',
  'del',
  'en',
  'para',
  'por',
  'que',
  'un',
  'una',
  'y',
  'o',
  'con',
  'se',
  'al',
  'lo',
  'es',
]);

/** A text as the words that carry meaning: lower case, no accents, no stop words. */
export const words = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

/**
 * How much a goal's words resemble a declaration's (its summary and the words it understands): the share of the goal's
 * words the declaration carries, 0 to 1. A fallback, never the first answer: a goal that names its region is sent by it.
 */
export function resemblance(goalText: string, d: Declaration): number {
  const asked = new Set(words(goalText));
  if (asked.size === 0) return 0;
  const known = new Set([...words(d.summary), ...d.understands.flatMap(words)]);
  let hit = 0;
  for (const w of asked) if (known.has(w)) hit += 1;
  return hit / asked.size;
}
