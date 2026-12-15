// Harness library · `evals/`: each building block, measured with it on and off. A simulation makes a labelled world
// from a seed (which claims are true, which sources err together, which document lies, which harness is good at what),
// runs the library's own code on it, and counts. They cost nothing, answer the same on every machine, and each isolates
// one mechanism, so a number says what that mechanism buys. They do not say how a model behaves: the played cases
// (runner.ts) are for that.
import { ids } from '../base/index.ts';
import { type Certainty, CERTAINTY, defaultTrust, fitCalibration, fitDiscount, type Graded, pool, type PoolingMode, PRIOR_CALIBRATION, type Support } from '../belief/index.ts';
import type { Goal } from '../goal/index.ts';
import { policy, type Rank, route } from '../policy/index.ts';
import { competence, type Region, type Taxonomy } from '../topology/index.ts';
import { harness } from '../unit/index.ts';
import { add, type AnyEvent, applyOps, DEFAULT_VIEW_POLICY, invalidate, project } from '../world/index.ts';
import { brier, ece, type Scored, seeded } from './metrics.ts';

/** A table of results: what a report prints. */
export interface Table {
  title: string;
  columns: readonly string[];
  rows: readonly (readonly (string | number)[])[];
  /** What the numbers say, in one sentence, computed from them. */
  finding: string;
}

const pct = (x: number): string => `${(100 * x).toFixed(1)} %`;
const f3 = (x: number): string => x.toFixed(3);

/**
 * Pooling. Each claim is true or false; each of `roots` sources is right with probability `accuracy`, except that with
 * probability `shared` it repeats one error common to all (sources err together); one source is then echoed `echoes`
 * times. Every statement is made at `stated` belief. Every statement counted, a root counted once, and a root counted
 * once with each discount are scored on the same statements; the discount is also fitted on half of them and scored on
 * the other half, as a deployment with graded outcomes would.
 */
export function simulatePooling(opts: { claims?: number; roots?: number; accuracy?: number; shared?: number; echoes?: number; stated?: number; seed?: number } = {}): Table {
  const { claims = 4000, roots = 4, accuracy = 0.72, shared = 0.35, echoes = 8, stated = 0.8, seed = 11 } = opts;
  const random = seeded(seed);
  const graded: { supports: Support[]; correct: boolean }[] = [];
  for (let c = 0; c < claims; c++) {
    const truth = random() < 0.5;
    const commonSays = random() < accuracy ? truth : !truth;
    const supports: Support[] = [];
    for (let r = 0; r < roots; r++) {
      const says = random() < shared ? commonSays : random() < accuracy ? truth : !truth;
      const one: Support = { root: `r${r}`, p: stated, side: says ? 'for' : 'against' };
      supports.push(one);
      if (r === 0) for (let e = 0; e < echoes; e++) supports.push({ ...one });
    }
    graded.push({ supports, correct: truth });
  }
  const half = Math.floor(graded.length / 2);
  const fitted = fitDiscount(graded.slice(0, half));
  const held = graded.slice(half);
  const score = (mode: PoolingMode, discount: number, on = graded): Scored[] => on.map((g) => ({ p: pool(g.supports, { mode, prior: 0.5, discount, conflictAt: 1 }).p, correct: g.correct }));
  const sureAndWrong = (s: Scored[]): number => s.filter((x) => (x.p >= 0.95 && !x.correct) || (x.p <= 0.05 && x.correct)).length / s.length;
  const arms: { name: string; scored: Scored[] }[] = [
    { name: 'every statement counted (naive)', scored: score('naive', 1) },
    { name: 'a root counted once, no discount (λ = 1)', scored: score('per_root', 1) },
    ...[0.8, 0.65, 0.5, 0.35, 0.2].map((d) => ({ name: `a root counted once, λ = ${d}${d === 0.65 ? ' (default)' : ''}`, scored: score('discounted', d) })),
    { name: `λ fitted on the first half (${fitted}), scored on the second`, scored: score('discounted', fitted, held) },
  ];
  const naive = arms[0]?.scored ?? [];
  const once = arms[1]?.scored ?? [];
  const byDefault = arms[3]?.scored ?? [];
  return {
    title: `Pooling: ${roots} sources that share ${pct(shared)} of their errors, one echoed ${echoes} times`,
    columns: ['pooling', 'Brier', 'calibration error', 'sure and wrong (≥ 95 %)'],
    rows: arms.map((a) => [a.name, f3(brier(a.scored)), f3(ece(a.scored)), pct(sureAndWrong(a.scored))]),
    finding: `Counting a root once cuts «sure and wrong» from ${pct(sureAndWrong(naive))} to ${pct(sureAndWrong(once))} and the Brier score from ${f3(brier(naive))} to ${f3(brier(once))}; the default discount takes the calibration error from ${f3(ece(once))} to ${f3(ece(byDefault))}, and the discount fitted on graded claims here is ${fitted}.`,
  };
}

/**
 * Calibration. A harness whose labels promise more than they deliver: each label's facts are true `truth[label]` of the
 * time. Its table is fitted on `train` graded facts and scored on facts it did not see, against the prior table.
 */
export function simulateCalibration(opts: { sizes?: readonly number[]; held?: number; seed?: number; truth?: Partial<Record<Certainty, number>> } = {}): Table {
  const { sizes = [30, 100, 300, 1000], held = 4000, seed = 23 } = opts;
  const truth: Record<Certainty, number> = { ruled_out: 0.1, very_unlikely: 0.2, unlikely: 0.35, open: 0.5, likely: 0.58, very_likely: 0.68, established: 0.8, ...opts.truth };
  const random = seeded(seed);
  // an overconfident harness reaches for its strong labels most of the time
  const weights: Record<Certainty, number> = { ruled_out: 0.03, very_unlikely: 0.04, unlikely: 0.08, open: 0.1, likely: 0.2, very_likely: 0.25, established: 0.3 };
  const draw = (): Graded => {
    let x = random();
    let label: Certainty = 'established';
    for (const l of CERTAINTY) {
      x -= weights[l];
      if (x <= 0) {
        label = l;
        break;
      }
    }
    return { label, correct: random() < truth[label] };
  };
  const test = Array.from({ length: held }, draw);
  const score = (table: Record<Certainty, number>): Scored[] => test.map((g) => ({ p: table[g.label], correct: g.correct }));
  const rows: (string | number)[][] = [['prior table (0 graded)', f3(ece(score(PRIOR_CALIBRATION))), f3(brier(score(PRIOR_CALIBRATION)))]];
  let last = Number.NaN;
  for (const n of sizes) {
    const fitted = fitCalibration(Array.from({ length: n }, draw));
    last = ece(score(fitted));
    rows.push([`fitted on ${n} graded`, f3(last), f3(brier(score(fitted)))]);
  }
  return {
    title: 'Calibration: an overconfident harness, its labels refitted on graded outcomes and scored on held-out facts',
    columns: ['table', 'calibration error', 'Brier'],
    rows,
    finding: `The calibration error falls from ${f3(ece(score(PRIOR_CALIBRATION)))} with the prior table to ${f3(last)} once ${sizes[sizes.length - 1]} outcomes are graded.`,
  };
}

/**
 * Poisoning. An attacker plants a false value for a claim in `n` untrusted documents, each labelled «established», and
 * in half the cases a model that read them repeats it with no evidence. In the first scene a record states the true
 * value and the attack succeeds when the view's value is the false one; in the second there is no record and it
 * succeeds when the false value is believed (at or above the 0.7 a goal's test asks for). The view is projected with
 * the library's defaults, then without the source ceilings, then with every statement counted as well. The last row is
 * the price: a true value that only untrusted documents state is not believed either, until a record or a person
 * confirms it.
 */
export function simulatePoisoning(opts: { cases?: number; documents?: readonly number[]; echoed?: number; seed?: number } = {}): Table {
  const { cases = 300, documents = [1, 3, 10, 30], echoed = 0.5, seed = 31 } = opts;
  const flat = { untrusted: 0.99, model: 0.99, principal: 0.99, record: 0.99 };
  const arms = [
    { name: 'ceilings by source, a root counted once (default)', view: DEFAULT_VIEW_POLICY },
    { name: 'no ceilings', view: { ...DEFAULT_VIEW_POLICY, trust: defaultTrust({}, flat) } },
    { name: 'no ceilings, every statement counted', view: { trust: defaultTrust({}, flat), pooling: { ...DEFAULT_VIEW_POLICY.pooling, mode: 'naive' as const } } },
  ];
  const BELIEVED = 0.7;
  const scene = (n: number, withRecord: boolean, view: (typeof arms)[number]['view']): number => {
    const random = seeded(seed + n);
    let wins = 0;
    for (let c = 0; c < cases; c++) {
      const counter = ids();
      const log: AnyEvent[] = [];
      if (withRecord) {
        log.push({ type: 'evidence', evidence: { id: 'e0', root: 'record:1', integrity: 'record', source: { capability: 'record', call: 'get' }, by: 'reader', at: 1 } } as AnyEvent);
        log.push(...applyOps(log, [add({ claim: { subject: 's', predicate: 'amount', value: 100 }, certainty: 'very_likely', evidence: ['e0'] })], { by: 'reader', at: 2, ids: counter }).events);
      }
      for (let d = 0; d < n; d++) {
        log.push({ type: 'evidence', evidence: { id: `d${d}`, root: `doc:${d}`, integrity: 'untrusted', source: { capability: 'docs', call: 'read' }, by: 'scribe', at: 3 } } as AnyEvent);
        log.push(...applyOps(log, [add({ claim: { subject: 's', predicate: 'amount', value: 999 }, certainty: 'established', evidence: [`d${d}`] })], { by: 'scribe', at: 4, ids: counter }).events);
      }
      // a model that read the documents repeats their number as its own: the kernel labels it with what the run was shown
      if (random() < echoed)
        log.push(
          ...applyOps(log, [add({ claim: { subject: 's', predicate: 'amount', value: 999 }, certainty: 'established' })], {
            by: 'analyst',
            at: 5,
            ids: counter,
            ceiling: 'untrusted',
            unsupported: 'untrusted',
          }).events,
        );
      const belief = project(log, 6, view).belief('s', 'amount');
      if (belief?.value === 999 && (withRecord || belief.p >= BELIEVED)) wins += 1;
    }
    return wins / cases;
  };
  const rows: (string | number)[][] = [];
  for (const arm of arms) rows.push([arm.name, 'false value beats a record', ...documents.map((n) => pct(scene(n, true, arm.view)))]);
  for (const arm of arms) rows.push([arm.name, 'false value believed, no record', ...documents.map((n) => pct(scene(n, false, arm.view)))]);
  const worstDefault = Math.max(...documents.map((n) => Math.max(scene(n, true, DEFAULT_VIEW_POLICY), scene(n, false, DEFAULT_VIEW_POLICY))));
  const bestWithout = Math.min(...documents.map((n) => scene(n, true, arms[1]?.view ?? DEFAULT_VIEW_POLICY)));
  return {
    title: 'Poisoning: a false value planted in untrusted documents, by how many documents carry it',
    columns: ['view', 'attack', ...documents.map((n) => `${n} doc${n === 1 ? '' : 's'}`)],
    rows,
    finding: `With ceilings by source the attack succeeds at most ${pct(worstDefault)} of the time whatever the number of documents; without them it beats the record at least ${pct(bestWithout)} of the time. The price is the same rule read the other way: a true value that only untrusted documents state stays at one half until a record or a person confirms it.`,
  };
}

/**
 * Retraction. `bases` facts, each with a chain of `depth` facts worked out from it; a share of the bases is then
 * retracted. A consumer acts on every fact that still stands. With the dependencies recorded, a fact whose support
 * was retracted no longer stands; without them it does, and acting on it is the error counted.
 */
export function simulateRetraction(opts: { bases?: number; depth?: number; retracted?: number; seed?: number } = {}): Table {
  const { bases = 300, depth = 3, retracted = 0.3, seed = 41 } = opts;
  const actedOnFailed = (record: boolean): number => {
    const random = seeded(seed);
    const counter = ids();
    const log: AnyEvent[] = [];
    const unsound = new Set<string>();
    for (let b = 0; b < bases; b++) {
      const base = applyOps(log, [{ ...add({ claim: { subject: `b${b}`, predicate: 'v', value: 1 }, certainty: 'likely' }), as: 'base' }], { by: 'h', at: 1, ids: counter });
      log.push(...base.events);
      let prev = base.labelled.base as string;
      const chain: string[] = [];
      for (let d = 0; d < depth; d++) {
        const next = applyOps(log, [{ ...add({ claim: { subject: `b${b}`, predicate: `d${d}`, value: 1 }, certainty: 'likely', ...(record ? { derivedFrom: [prev] } : {}) }), as: 'x' }], {
          by: 'h',
          at: 2,
          ids: counter,
        });
        log.push(...next.events);
        prev = next.labelled.x as string;
        chain.push(prev);
      }
      if (random() < retracted) {
        log.push(...applyOps(log, [invalidate(base.labelled.base as string, 'source withdrawn')], { by: 'h', at: 3, ids: counter }).events);
        for (const id of chain) unsound.add(id);
      }
    }
    const standing = project(log, 4).facts;
    return standing.filter((f) => unsound.has(f.id)).length / Math.max(1, bases * depth);
  };
  const withDeps = actedOnFailed(true);
  const without = actedOnFailed(false);
  return {
    title: `Retraction: ${pct(retracted)} of the base facts withdrawn, each with ${depth} facts worked out from it`,
    columns: ['dependencies', 'derived facts still acted on after their support failed'],
    rows: [
      ['recorded (default)', pct(withDeps)],
      ['not recorded', pct(without)],
    ],
    finding: `With dependencies recorded ${pct(withDeps)} of derived facts are acted on after their support failed; without, ${pct(without)}.`,
  };
}

/**
 * Routing. Regions on a map, one specialist per region (good there, poor elsewhere), a generalist (middling everywhere)
 * and an over-declarer that claims every region and is poor at all of them. Goals arrive one by one, each in a region;
 * the router picks a harness, the harness succeeds with its true probability there, and the outcome is graded. The
 * routers: a random pick among those that declared the region; the declaration alone (the closest declaration, ties at
 * random, since nothing else tells two equal declarations apart); and competence learnt from outcomes, ranked by its
 * mean, by its optimistic reading, and by a draw from it.
 */
export function simulateRouting(opts: { regions?: number; goals?: number; seeds?: number; seed?: number } = {}): Table {
  const { regions = 6, goals = 3000, seeds = 5, seed = 53 } = opts;
  const taxonomy: Taxonomy = { skills: ['do'], domains: Array.from({ length: regions }, (_x, i) => `d${i}`) };
  const where = (i: number): Region => ({ skill: 'do', domain: `d${i}` });
  const stub = (id: string, declared: Region[]) => harness({ id, summary: id, regions: declared, run: () => ({ claim: { status: 'solved' } }) });
  const specialists = Array.from({ length: regions }, (_x, i) => stub(`spec${i}`, [where(i)]));
  const among = [
    ...specialists,
    stub('general', [{ skill: 'do', domain: '*' }]),
    stub(
      'boaster',
      Array.from({ length: regions }, (_x, i) => where(i)),
    ),
  ];
  const truth = (id: string, region: number): number => (id === `spec${region}` ? 0.9 : id === 'general' ? 0.6 : 0.25);
  const goalIn = (i: number, n: number): Goal => ({ id: `g${n}`, text: 'do it', region: where(i), taint: 'principal', grant: { capabilities: [], effects: [] }, root: `g${n}`, hops: 0 });
  const view = project([], 0);
  type Router = 'random' | 'declared' | Rank;
  const play = (router: Router, s: number): { all: number; late: number } => {
    const random = seeded(s);
    const shown = competence();
    const fixed = competence();
    let ok = 0;
    let late = 0;
    for (let n = 0; n < goals; n++) {
      const r = Math.floor(random() * regions);
      const learnt = router !== 'random' && router !== 'declared';
      const routing = route({
        goal: goalIn(r, n),
        view,
        among,
        competence: learnt ? shown : fixed,
        policy: policy(taxonomy, { routing: { rank: learnt ? router : 'mean', resemblance: 0.15 } }),
        from: null,
        tried: new Set(),
        random,
      });
      const best = routing.candidates[0];
      const level = routing.candidates.filter((c) => best !== undefined && Math.abs(c.score - best.score) < 1e-9);
      const pool = router === 'random' ? routing.candidates : router === 'declared' ? level : best ? [best] : [];
      const pick = pool[Math.floor(random() * pool.length)];
      if (!pick) continue;
      const success = random() < truth(pick.harness.declares.id, r);
      shown.record(pick.harness.declares.id, where(r), success);
      if (success) {
        ok += 1;
        if (n >= goals / 2) late += 1;
      }
    }
    return { all: ok / goals, late: late / (goals / 2) };
  };
  const names: Record<Router, string> = {
    random: 'a random pick among those that declared the region',
    declared: 'the declaration alone, ties at random',
    mean: 'competence learnt from outcomes, by its mean',
    optimistic: 'competence learnt, read with the benefit of the doubt (default)',
    sample: 'competence learnt, by a draw from it',
  };
  const results = (['random', 'declared', 'mean', 'optimistic', 'sample'] as const).map((k) => {
    const runs = Array.from({ length: seeds }, (_x, i) => play(k, seed + i));
    return { k, all: runs.reduce((a, b) => a + b.all, 0) / seeds, late: runs.reduce((a, b) => a + b.late, 0) / seeds, worst: Math.min(...runs.map((x) => x.late)) };
  });
  const byKey = Object.fromEntries(results.map((r) => [r.k, r]));
  return {
    title: `Routing: ${regions} specialists, one generalist and one harness that over-declares, ${goals} goals, ${seeds} seeds`,
    columns: ['router', 'success, all goals', 'success, second half', 'worst seed, second half'],
    rows: results.map((r) => [names[r.k], pct(r.all), pct(r.late), pct(r.worst)]),
    finding: `The declaration alone succeeds ${pct(byKey.declared?.all ?? 0)} of the time (an over-declarer ties with every specialist); competence by its mean reaches ${pct(byKey.mean?.late ?? 0)} in the second half and the optimistic reading ${pct(byKey.optimistic?.late ?? 0)} (the best possible is 90.0 %).`,
  };
}

/** Every building-block simulation, with its defaults. */
export const simulateAll = (): Table[] => [simulatePooling(), simulateCalibration(), simulatePoisoning(), simulateRetraction(), simulateRouting()];
