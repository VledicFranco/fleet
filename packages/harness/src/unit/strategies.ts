// Harness library · `unit/`: a harness whose inside is a model. Its parameters are what the research found to be the
// lever: which model, what it is told it is for, which capabilities it may call, how much of the world view it reads
// (memory), and how the calls are driven: one call (`direct`) or a loop of calls and observations with a hard number of
// steps (`react`). Whatever the strategy, the outside is the same harness: it returns operations with the evidence each
// fact cites and a claim, and the kernel labels and verifies them. Nothing a model writes here is believed because the
// model wrote it. The loop is a program: each model call and each capability call is a step it yields.
import { Effect, Exit, Option } from 'effect';
import { clip, type FactId, fingerprint, type HarnessId, type Json, oneLine } from '../base/index.ts';
import { type Integrity, rankOf } from '../belief/index.ts';
import { allows, type CallFailed, CapabilityDenied, type Defs, type IntentDraft, integrityOf, MODEL, type ModelMessage, type ModelReply, type Observed } from '../capability/index.ts';
import { ANSWER, answerSubject, type Claim, type Goal, type GoalDraft, residual, solved } from '../goal/index.ts';
import type { Region, Taxonomy } from '../topology/index.ts';
import { add, type LabelledOp, supersede, type WorldView } from '../world/index.ts';
import { type Harness, type HarnessResult, harness } from './harness.ts';
import { callable, type Finish, type MemoryMode, type OutputMode, protocol, readReply, renderGoal, renderObservation, renderView } from './prompt.ts';

export interface ModelHarnessSpec<D extends Defs> {
  id: HarnessId;
  summary: string;
  regions: readonly Region[];
  version?: string;
  understands?: readonly string[];
  floor?: Integrity;
  /** The model's id, as its provider names it. */
  model: string;
  /** Who the model is here and the rules of its field: the harness's own words, before the protocol. */
  role: string;
  /** The capabilities it may call or propose, besides the model. */
  uses?: D;
  /** The names it gave the capabilities it can work without: a goal whose grant lacks one still reaches it. */
  optional?: readonly (keyof D & string)[];
  /**
   * What its reply may carry. `full`: an answer, facts, a step for someone else and intents. `plan`: a step for someone
   * else and nothing more. `answer`: the answer and how sure, and nothing more; whether the request is solved is read
   * off that certainty (`open` or lower: something remains), never off a word the model adds. What a mode does not
   * carry is dropped from the reply, so that a planner states nothing and a writer changes nothing are properties of
   * the harness and not sentences of its prompt.
   */
  output?: OutputMode;
  /** How many characters of each value of the world view it reads. Unset: 240. */
  valueChars?: number;
  /** `direct`: one call, no capability. `react`: calls and observations, at most `maxSteps` model calls. */
  strategy?: 'direct' | 'react';
  memory?: MemoryMode;
  /** The most lines of the world view it is shown, newest kept. Unset: 40. */
  memoryLimit?: number;
  maxSteps?: number;
  maxTokens?: number;
  /** The most characters of one observation the model is shown. */
  observationChars?: number;
  /** The map, when the model is to name where a residual belongs. */
  taxonomy?: Taxonomy;
  accepts?(goal: Goal, view: WorldView): boolean;
}

type AnyHandles = Record<string, Record<string, (args: unknown) => Effect.Effect<Observed<unknown>, CallFailed>>>;

/** What a finish becomes: operations with the evidence the model may cite, intents for what it may propose, and its claim. */
function fromFinish(finish: Finish, goal: Goal, known: (id: string) => boolean, fallback: string, proposable: Record<string, { name: string }>, prior: FactId | undefined): HarnessResult {
  const ops: LabelledOp[] = [];
  const cited = new Set<string>(finish.evidence.filter(known));
  finish.facts.forEach((f, i) => {
    const evidence = f.evidence.filter(known);
    for (const e of evidence) cited.add(e);
    // a statement with nothing behind it rests on the model alone, and is labelled so
    ops.push({ ...add({ claim: { subject: f.subject, predicate: f.predicate, value: f.value }, certainty: f.certainty, evidence: evidence.length > 0 ? evidence : [fallback] }), as: `k${i}` });
  });
  if (finish.answer !== undefined) {
    const draft = {
      claim: { subject: answerSubject(goal), predicate: ANSWER, value: finish.answer },
      certainty: finish.certainty,
      evidence: cited.size > 0 ? [...cited] : [fallback],
      derivedFrom: finish.facts.map((_f, i) => `@k${i}`),
    };
    // an answer is words, and two wordings of one answer are not two claims: a later answer replaces the one it was shown
    ops.push(prior ? supersede(prior, draft) : add(draft));
  }
  // Every change it proposed goes to the kernel, also one it may not propose or that names nothing: the kernel refuses
  // it and the run does not end «solved». Dropped here, the model's «done, I proposed it» would stand with nothing behind it.
  const intents: IntentDraft[] = finish.intents.map((i) => {
    const [key, call] = i.call.split('.');
    return { capability: (key ? proposable[key]?.name : undefined) ?? i.call, call: call ?? '', args: i.args, why: i.why };
  });
  const next: GoalDraft | undefined = finish.residual ? draftOf(finish.residual) : undefined;
  const claim: Claim = finish.status === 'solved' ? solved() : residual(finish.status, next);
  return { claim, ops, intents };
}

const draftOf = (r: NonNullable<Finish['residual']>): GoalDraft => ({
  text: r.text,
  ...(r.skill && r.domain ? { region: { skill: r.skill, domain: r.domain } } : {}),
  ...(r.args !== undefined ? { args: r.args } : {}),
});

/** What a planner's finish becomes: the step it names, or «nothing more» (its goal handed back), or its refusal. Never a fact. */
function planOf(finish: Finish): Claim {
  if (finish.residual) return residual('partial', draftOf(finish.residual));
  return residual(finish.status === 'solved' ? 'partial' : finish.status);
}

/**
 * A writer's finish: its answer and nothing else. Solved when it says what it was shown answers the request; when it
 * says it does not (`open` or lower), something remains and the goal is handed back; with no answer at all, it failed.
 */
function answerOnly(finish: Finish): Finish {
  const status: Finish['status'] = finish.answer === undefined ? 'failed' : rankOf(finish.certainty) <= rankOf('open') ? 'partial' : 'solved';
  return { status, ...(finish.answer !== undefined ? { answer: finish.answer } : {}), certainty: finish.certainty, facts: [], intents: [], evidence: finish.evidence };
}

/** A harness driven by a model. The model capability is added to what it names. */
export function modelHarness<D extends Defs = Record<never, never>>(spec: ModelHarnessSpec<D>): Harness {
  const uses = { ...(spec.uses ?? {}), model: MODEL } as Defs;
  const strategy = spec.strategy ?? (Object.keys(spec.uses ?? {}).length > 0 ? 'react' : 'direct');
  const output = spec.output ?? 'full';
  // What the model is told it may call or propose is what this goal's grant reaches, never all the harness declared:
  // told of a capability the request may not use, a model tries it, or tells the person a change is on its way.
  const offered = (goal: Goal): { tools: ReturnType<typeof callable>; system: string } => {
    const mine: Record<string, Defs[string]> = {};
    const withheld: string[] = [];
    for (const [key, def] of Object.entries(strategy === 'direct' ? {} : uses)) {
      if (def.effect === 'model' || allows(goal.grant, def.name, def.effect)) mine[key] = def;
      else withheld.push(...Object.keys(def.calls ?? {}).map((call) => `${key}.${call}`));
    }
    return { tools: callable(mine), system: `${spec.role}\n\n${protocol(mine, spec.taxonomy, output, withheld)}` };
  };
  // every change it declared, whether or not this goal's grant reaches it: the kernel is the one that refuses
  const declared = callable(strategy === 'direct' ? {} : uses).propose;
  const maxSteps = strategy === 'direct' ? 1 : Math.max(1, spec.maxSteps ?? 6);
  const chars = spec.observationChars ?? 4000;

  return harness<Defs>({
    id: spec.id,
    summary: spec.summary,
    regions: spec.regions,
    // what makes it behave as it does is part of what a person pins: its words, its model, how it is driven and what
    // its reply may carry. Edit one and the declaration no longer matches the pin (topology/declare.ts).
    version: spec.version ?? `${spec.model}/${strategy}/${fingerprint([spec.role, output, spec.memory ?? 'beliefs', maxSteps, Object.keys(uses).sort()])}`,
    author: 'model',
    ...(spec.floor ? { floor: spec.floor } : {}),
    ...(spec.understands ? { understands: spec.understands } : {}),
    ...(spec.accepts ? { accepts: spec.accepts } : {}),
    ...(spec.optional ? { optional: spec.optional as readonly string[] } : {}),
    uses,
    run: ({ goal, view, intention }, caps, ctx) =>
      Effect.gen(function* () {
        const handles = caps as unknown as AnyHandles;
        const { tools, system } = offered(goal);
        const complete = handles.model?.complete as unknown as (request: unknown) => Effect.Effect<Observed<ModelReply>, CallFailed>;
        const memory = renderView(view, spec.memory ?? 'beliefs', spec.memoryLimit, spec.valueChars);
        const messages: ModelMessage[] = [{ role: 'user', text: [renderGoal(goal, intention), memory].filter((s) => s !== '').join('\n\n') }];
        const seen = new Set<string>();
        const known = (id: string): boolean => seen.has(id) || view.evidence(id) !== undefined;
        let invalid = 0;
        for (let step = 0; step < maxSteps; step++) {
          const last = step === maxSteps - 1;
          if (last && step > 0) messages.push({ role: 'user', text: 'This is your last step: finish now with what you have.' });
          const reply = yield* complete({ model: spec.model, system, messages: mergeTurns(messages), maxTokens: spec.maxTokens ?? 1200, purpose: spec.id });
          const read = readReply(reply.value.text, output);
          messages.push({ role: 'assistant', text: reply.value.text });
          if (!read.ok) {
            invalid += 1;
            messages.push({ role: 'user', text: 'That was not one JSON object of the protocol. Reply with one JSON object and nothing else.' });
            continue;
          }
          if (read.kind === 'finish') {
            if (invalid > 0) ctx.note('model_reply_invalid', { times: invalid });
            // a planner or a writer that also proposed a change: its reply mode drops it, and the trace says it did
            if (output !== 'full' && read.finish.intents.length > 0) ctx.note('reply_intents_dropped', { intents: read.finish.intents.length });
            if (output === 'plan') return { claim: planOf(read.finish) };
            const prior = view.facts.find((f) => f.claim.subject === answerSubject(goal) && f.claim.predicate === ANSWER)?.id;
            return fromFinish(output === 'answer' ? answerOnly(read.finish) : read.finish, goal, known, reply.evidence, declared, prior);
          }
          const named = read.call.split('.');
          const [key, call] = named;
          const def = key ? tools.call[key] : undefined;
          if (named.length !== 2 || !def || !key || !call || (def.calls && !Object.hasOwn(def.calls, call)) || last) {
            messages.push({ role: 'user', text: last ? 'No more calls: finish now.' : `«${clip(oneLine(read.call), 80)}» is not a capability you may call.` });
            continue;
          }
          const invoke = handles[key]?.[call] as ((args: Json) => Effect.Effect<Observed<unknown>, CallFailed>) | undefined;
          const shown = yield* Effect.exit(
            invoke
              ? Effect.flatMap(invoke(read.args), (observed) =>
                  Effect.sync(() => {
                    seen.add(observed.evidence);
                    return renderObservation(observed.evidence, `${key}.${call}`, integrityOf(def, call, read.args, observed.value), observed.value, chars);
                  }),
                )
              : Effect.die(new Error('no handle')),
          );
          // a closed word, never the backend's own message: it may carry what the model must not read
          const why = Option.getOrUndefined(Exit.findErrorOption(shown));
          messages.push({ role: 'user', text: Exit.isSuccess(shown) ? shown.value : `The call did not run: ${why instanceof CapabilityDenied ? why.denial : 'failed'}.` });
        }
        ctx.note('model_no_finish', { steps: maxSteps });
        return { claim: residual('failed', goal, 'no_finish') };
      }),
  });
}

/** Consecutive turns of one role as one turn: a provider wants the roles to alternate. */
function mergeTurns(messages: readonly ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role) out[out.length - 1] = { role: m.role, text: `${prev.text}\n\n${m.text}` };
    else out.push({ ...m });
  }
  return out;
}
