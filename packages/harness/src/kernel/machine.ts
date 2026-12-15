// Harness library · `kernel/`: the one place a harness is run. Everything a deployment relies on is decided here, by
// code, for every harness alike: whether it may run on this goal (bounds, authority, taint), what it is shown and
// handed, what its operations are labelled, whether its changes to the world are performed, held or refused, and
// whether its «solved» is true. A harness, however it is built, cannot mark a goal solved, raise a fact's integrity,
// widen a grant or choose who runs next: it can only return values this function reads. That is the whole trusted base:
// a harness that is wrong or subverted is caught by what it cannot do, not by being asked to behave.
//
// A run is a program (Effect): the harness's own program runs on a fiber of its own, with nothing in its context, and
// how that one ended (a result, a typed failure, a defect, the deadline) is read off its exit, so nothing a harness does
// ends the kernel or reaches the request's services. The kernel's own bookkeeping of a run (putting back a discarded
// try, the trace) is done even when whoever runs the request stops it midway; the stop takes effect once it is.
import { Cause, Effect, Exit, Option } from 'effect';
import type { EffectId } from '../base/index.ts';
import { fingerprint, isWord, jsonCopy, NOT_JSON } from '../base/index.ts';
import { atLeast, type Integrity, meet } from '../belief/index.ts';
import {
  allows,
  type AnyCapability,
  type CallEvent,
  compensate,
  type EffectDeps,
  type EffectEvent,
  handlesFor,
  integrityOf,
  type Intent,
  type IntentDraft,
  intentId,
  intersect,
  invoke,
  isOutOfBounds,
  type Observed,
  perform,
  readEffects,
} from '../capability/index.ts';
import { followOn, type Goal, type GoalDraft, goalKey, type Intention, isFailure, type Outcome, type Reason } from '../goal/index.ts';
import { decideEffect, route } from '../policy/index.ts';
import { ANY, inTaxonomy } from '../topology/index.ts';
import type { Ctx, Delegated, Harness, HarnessResult, Proposal } from '../unit/index.ts';
import { add, applyOps, project, type WorldEvent, type WorldView } from '../world/index.ts';
import { readAnswer } from './answer.ts';
import { GRACE_MS, onFiberOfItsOwn, OUT_OF_TIME, programOf, type Running, stopping } from './fibers.ts';
import { happened, isDenied, type RunLog } from './log.ts';
import { type Denied, isGoal, type Machine, type MachineConfig, type RunState, type Services } from './state.ts';
import { closedWords, KERNEL } from './verdicts.ts';

export function machine(svc: Services, cfg: MachineConfig, st: RunState): Machine {
  const emitTo =
    (log: RunLog) =>
    (event: WorldEvent | CallEvent | EffectEvent): void => {
      if (event.type === 'call') st.trace.push(event);
      else log.append(event);
    };
  const effectDeps = (log: RunLog): EffectDeps => ({
    backends: svc.backends,
    meter: st.meter,
    limits: cfg.limits,
    ids: st.ids,
    now: svc.now,
    deadline: svc.deadline,
    emit: emitTo(log),
    defs: Object.fromEntries(st.defs),
  });
  const viewOf = (log: RunLog, floor?: Integrity): WorldView => project(log.all(), svc.now(), { ...cfg.view, ...(floor ? { floor } : {}) });
  // what was done to the world is a fact about the world: it cites the call that did it, and says which call, never its arguments
  const made = (intent: Intent, log: RunLog): Effect.Effect<Observed<unknown> | null> =>
    Effect.map(perform(intent, log.all(), effectDeps(log)), (observed) => {
      if (observed === null) return null;
      const done = add({ claim: { subject: `effect:${intent.id}`, predicate: 'performed', value: `${intent.capability}.${intent.call}` }, certainty: 'established', evidence: [observed.evidence] });
      log.append(...applyOps(log.all(), [done], { by: KERNEL, at: svc.now(), ids: st.ids, kernel: true }).events);
      return observed;
    });
  const carryOut = (intent: Intent, log: RunLog): Effect.Effect<boolean> => Effect.map(made(intent, log), (observed) => observed !== null);
  /** How far an answer is to be trusted, as the broker labelled its evidence: a capability's own code that throws on it gives the lowest. */
  const answeredAs = (def: AnyCapability, call: string, args: unknown, value: unknown): Integrity => {
    try {
      return integrityOf(def, call, args, value);
    } catch {
      return 'untrusted';
    }
  };
  /** Not allowed, and nothing in the log to show for it: kept for this leg, and written down when the request ends. */
  const deny = (what: Denied['what'], goal: Goal): void => {
    const region = goal.region && inTaxonomy(goal.region, cfg.policy.taxonomy) ? `${goal.region.skill}@${goal.region.domain}` : undefined;
    st.denied.push({ seq: st.deniedSeq++, what, goal: goal.id, ...(region ? { region } : {}) });
  };
  /**
   * What every harness on the way is told besides its goal. What the kernel decided about each change is read off the
   * log's record of effects each time, so it is true after a try was discarded, after a resume and however many facts
   * a view holds; it names a capability as declared and a call the capability lists, never a word a harness chose.
   */
  const intentionOf = (goal: Goal, log: RunLog): Intention => {
    const root = st.goals.get(goal.root);
    const all = log.all();
    const effects = readEffects(all);
    const changes: Intention['changes'][number][] = [];
    for (const intent of effects.intents.values()) {
      const state = effects.performed.has(intent.id) ? 'performed' : effects.held.has(intent.id) ? 'held' : effects.refused.has(intent.id) ? 'refused' : null;
      const def = st.defs.get(intent.capability);
      if (state === null || !def) continue;
      changes.push({ capability: def.name, ...(def.calls && Object.hasOwn(def.calls, intent.call) ? { call: intent.call } : {}), state });
    }
    const denied = [...all.filter(isDenied), ...st.denied].map((d) => ({ what: d.what, ...(d.region ? { region: d.region } : {}) }));
    return { root: goal.root, text: root?.text ?? goal.text, path: [...st.path], changes, denied };
  };
  /** A draft as one more hop of `from`, stamped; a region that is not on the map is dropped, not trusted. */
  const stamp = (from: Goal, draft: GoalDraft, shown: Integrity): Goal => {
    const clean: GoalDraft = { ...draft };
    if (clean.region && !inTaxonomy(clean.region, cfg.policy.taxonomy)) delete clean.region;
    const next = followOn(from, clean, st.ids.next('g'), shown);
    st.goals.set(next.id, next);
    st.trace.push({
      type: 'opened',
      goal: next.id,
      root: next.root,
      hops: next.hops,
      taint: next.taint,
      ...(next.region ? { region: `${next.region.skill}@${next.region.domain}` } : {}),
      at: svc.now(),
    });
    return next;
  };

  /**
   * A try that is discarded: what it did to the world is put back, and only what happened (calls, effects) is kept of
   * its log. Answers how many of its changes could not be put back; those stand, and the log says so.
   */
  const discard = (log: RunLog): Effect.Effect<number> =>
    Effect.gen(function* () {
      const mine = readEffects(log.own()).standing;
      const left = mine.length > 0 ? (yield* compensate(mine, log.all(), effectDeps(log))).left : 0;
      if (left > 0) svc.log('warn', 'harness.change_not_undone', { changes: left });
      log.commit(happened);
      return left;
    });

  function run(h: Harness, goal: Goal, opts: { atomic?: boolean }, depth: number, outer: RunLog): Effect.Effect<Delegated> {
    // the kernel's part of a run is not cut by a stop; only the wait for the harness's own program is (`restore`)
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const d = h.declares;
        const started = svc.now();
        const before = st.meter.total();
        const refusedBefore = new Set(readEffects(outer.all()).refused);
        const deniedFrom = st.deniedSeq;
        for (const def of Object.values(h.uses)) st.defs.set(def.name, def);

        const end = (
          outcome: Outcome,
          log: RunLog,
          info: { kept?: boolean; facts?: number; refused?: number; held?: number; ceiling?: Integrity; standing?: number; taint?: Integrity } = {},
        ): Delegated => {
          const spent = st.meter.total();
          st.trace.push({
            type: 'run',
            harness: d.id,
            goal: goal.id,
            status: outcome.status,
            ...(outcome.status === 'residual' ? { reason: outcome.reason } : {}),
            ...(outcome.status === 'solved' ? { verified: outcome.verified } : {}),
            kept: info.kept ?? true,
            depth,
            facts: info.facts ?? 0,
            refused: info.refused ?? 0,
            held: info.held ?? 0,
            ...(info.ceiling ? { ceiling: info.ceiling } : {}),
            ...(info.standing ? { standing: info.standing } : {}),
            calls: spent.calls - before.calls,
            modelCalls: spent.modelCalls - before.modelCalls,
            usd: spent.usd - before.usd,
            ms: svc.now() - started,
            at: started,
          });
          if (!h.parts) st.path.push({ goal: goal.id, by: d.id, left: outcome.status === 'residual' ? outcome.reason : outcome.status });
          // what it hands back is as tainted as the run was, and as the goal it hands back
          const taint = meet(info.taint ?? goal.taint, outcome.status === 'solved' ? 'record' : outcome.goal.taint);
          return { outcome, view: viewOf(log), goal: outcome.status === 'solved' ? goal : outcome.goal, taint };
        };
        const stop = (reason: Reason): Delegated => end({ status: 'residual', reason, goal }, outer, { kept: false });

        // 1. bounds: depth, hand-offs, time and spend, the person's stop
        if (depth > cfg.maxDepth) return stop('loop');
        if (goal.hops > cfg.policy.maxHops) return stop('hop_limit');
        if (svc.halted() || started >= svc.deadline || st.meter.over(cfg.limits) !== null || st.runs >= cfg.maxRuns) return stop('budget');
        st.runs += 1;

        // 2. authority: what the goal was granted, met with what the harness declared; and input no more tainted than it accepts
        // A grant that does not reach what the harness needs is a step the person may not have taken: it is denied, and the
        // request says so. A goal more tainted than the harness accepts is the harness declining work, not a permission:
        // another harness may take it, and nothing is denied.
        const granted = intersect(goal.grant, d.grant);
        if (!d.needs.every((c) => granted.capabilities.includes(c))) {
          deny('step', goal);
          return stop('not_authorized');
        }
        // A composite reads nothing itself: each part checks its own floor (and its grant first) when it runs, so wrapping a
        // harness changes neither what it may do nor whether its refusal is said.
        if (!h.parts?.length && !atLeast(goal.taint, d.floor)) return stop('not_authorized');

        // 3. what it is shown, and whether this is a circle
        const log = opts.atomic ? outer.fork() : outer;
        const shown = viewOf(log, d.floor);
        // the same harness on the same goal with nothing new to go on: what it is shown, how much was read that it is not
        // shown (a planner after a desk read a note has more to go on, though no fact of it), and what was done, held,
        // refused or not allowed since (it is told each, and may go on to another step)
        const effectsSoFar = readEffects(log.all());
        const circle = [
          d.id,
          goalKey(goal),
          fingerprint(shown.facts.map((f) => f.id)),
          shown.withheld,
          effectsSoFar.performed.size,
          effectsSoFar.held.size,
          effectsSoFar.refused.size,
          st.denied.length,
        ].join('|');
        if (st.seen.has(circle)) return stop('loop');
        st.seen.add(circle);

        // 4. what it is handed
        const { handles, exposure, close } = handlesFor(h.uses, granted, d.id, effectDeps(log));
        /** Whether the harness's program is still this run: once it ended, what it left running is handed nothing more. */
        let open = true;
        /** The runs it started that have not ended: each on a fiber of the kernel's, stopped when this run ends. */
        const children = new Set<Running<Delegated>>();
        /** A line in the trace under this harness's name: the kernel's own, and the harness's while its run is open. */
        const traceNote = (event: string, fields?: Readonly<Record<string, string | number | boolean>>): void => {
          st.trace.push({ type: 'note', harness: d.id, event: isWord(event) ? event : 'note', ...(fields ? { fields } : {}), at: svc.now() });
        };
        /** What this run showed of the harness, for routing to learn from: a store that throws loses that one record. */
        const remember = (ok: boolean): void => {
          try {
            cfg.competence.record(d.id, goal.region ?? { skill: ANY, domain: ANY }, ok);
          } catch {
            // the run's own ending is not changed by what the store does
          }
        };
        const strict = cfg.policy.exposure === 'strict';
        /** The lowest integrity of every view this run was given after it started: what another harness left, read through its own floor. */
        let read: Integrity = 'record';
        const look = (): WorldView => {
          const view = viewOf(log, d.floor);
          read = meet(read, view.lowest);
          return view;
        };
        /** The lowest taint among the runs whose outcome this one was handed whole: what it passes on is no better. */
        let ran: Integrity = 'record';
        /** The lowest integrity among what the changes it proposed while it went on answered (made, or prepared for a person): the run read each. */
        let acted: Integrity = 'record';
        /** The changes it proposed while it went on that wait for a person: they end the run as one handed back at its end does. */
        const heldDuring: EffectId[] = [];
        /** The changes it proposed that the kernel is still deciding or making: each is finished before the run's own bookkeeping. */
        const proposing = new Set<Promise<void>>();
        /** The lowest integrity of what shaped this run so far: the goal, every answer its handles and its own changes gave and, for a model, what it was shown. */
        const runTaint = (): Integrity => meet(meet(meet(goal.taint, exposure.lowest()), acted), d.author === 'model' && strict ? meet(shown.lowest, read) : 'record');
        /**
         * One proposed change, decided by the policy: made, held for a person or refused, and written down. The one path
         * for a change a run hands back at its end and for one it proposes while it goes on (`during`), which is the
         * only one whose answer the run reads: its preview is prepared, and what it answered lowers the run's taint.
         */
        const settleIntent = (draft: IntentDraft, during: boolean): Effect.Effect<Proposal> =>
          Effect.gen(function* () {
            const def = Object.values(h.uses).find((x) => x.name === draft.capability);
            // A change that names nothing the harness may propose is not made and not offered, exactly as one the rule
            // refuses: it counts as refused, so the run that proposed it does not go on to say «solved».
            if (!def) {
              traceNote('intent_unknown_capability');
              deny('change', goal);
              return { decision: 'refuse', why: 'unknown_capability' };
            }
            // a capability that lists its calls is proposed by one of them: its compensations and anything else its backend has are not on offer
            if (def.calls && !Object.hasOwn(def.calls, draft.call)) {
              traceNote('intent_unknown_call');
              deny('change', goal);
              return { decision: 'refuse', why: 'unknown_call' };
            }
            // Its way back is made by the kernel with nobody asked, when a try is discarded: it is one of the calls the
            // capability names as a way back, or the change is not made. Otherwise proposing an allowed change would be
            // a way to have any call of its backend made, under no rule.
            if (draft.undo !== undefined && !(def.compensations ?? []).includes(draft.undo?.call)) {
              traceNote('intent_unknown_undo');
              deny('change', goal);
              return { decision: 'refuse', why: 'unknown_call' };
            }
            const id = intentId(draft, goal.root);
            const effects = readEffects(log.all());
            // made already, or being made right now by another proposal of the same change: not made twice
            if (effects.performed.has(id) || st.making.has(id)) return { decision: 'perform', id, state: 'already' };
            const intent: Intent = { ...draft, id, effect: def.effect, by: d.id, taint: runTaint(), root: goal.root, at: svc.now() };
            const verdict = decideEffect(cfg.policy.effects, intent, def.effect, allows(granted, def.name, def.effect), effects.endorsed.has(id));
            const proposed: EffectEvent = { type: 'intent', intent, decision: verdict.decision, why: verdict.why };
            log.append(proposed);
            if (verdict.decision === 'refuse') return { decision: 'refuse', why: verdict.why };
            if (verdict.decision === 'hold') {
              // what the person will be shown, prepared while the run is there to read it (a capability that prepares one)
              const preview = during && def.previews && Object.hasOwn(def.previews, draft.call) ? def.previews[draft.call] : undefined;
              if (preview === undefined) return { decision: 'hold', id, preview: null };
              const shownTo = yield* Effect.exit(invoke(def, preview, draft.args, d.id, effectDeps(log)));
              if (!Exit.isSuccess(shownTo)) return { decision: 'hold', id, preview: null };
              acted = meet(acted, answeredAs(def, preview, draft.args, shownTo.value.value));
              return { decision: 'hold', id, preview: shownTo.value };
            }
            st.making.add(id);
            const observed = yield* Effect.ensuring(
              made(intent, log),
              Effect.sync(() => void st.making.delete(id)),
            );
            if (observed === null) return { decision: 'perform', id, state: 'failed' };
            if (during) acted = meet(acted, answeredAs(def, draft.call, draft.args, observed.value));
            return { decision: 'perform', id, state: 'made', observed };
          });
        const ctx: Ctx = {
          run: (child, target, o) =>
            Effect.gen(function* () {
              if (!open) return yield* Effect.die(new Error('a run that has ended starts nothing'));
              const next = isGoal(target) ? (st.goals.get(target.id) ?? goal) : stamp(goal, target, runTaint());
              // The kernel's code for the other run is the kernel's: it runs on a fiber of its own, so nothing this
              // harness provides around the call (a clock, a service) reaches it, and it is this run's until it ends:
              // started from a fiber the harness detached, it is stopped when this run ends, before its bookkeeping.
              const exit = yield* Effect.callback<Exit.Exit<Delegated>>((resume) => {
                if (!open) {
                  resume(Effect.die(new Error('a run that has ended starts nothing')));
                  return;
                }
                const fiber = Effect.runFork(run(child, next, { atomic: o?.atomic === true }, depth + 1, log));
                children.add(fiber);
                fiber.addObserver((ended) => {
                  children.delete(fiber);
                  resume(Effect.succeed(ended));
                });
                return stopping(fiber);
              });
              if (Exit.isFailure(exit)) return yield* Effect.failCause(exit.cause);
              const done = exit.value;
              // the facts it reads of the other's work are what its own floor lets it read, and they count as read
              const view = look();
              // Code passes an outcome on as it came: the goal that remains carries its own taint, and so does this run's answer.
              if (!(d.author === 'model' && strict)) {
                ran = meet(ran, done.taint);
                return { ...done, view };
              }
              // A harness a model drives reads the outcome's own words (the goal that remains, a note) as it reads a fact: at
              // or above its floor they count as read; below it, it is told how the run ended and none of the other's words.
              if (atLeast(done.taint, d.floor)) {
                read = meet(read, done.taint);
                return { ...done, view };
              }
              return { ...closedWords(done, next), view };
            }),
          pick: (target, among, tried, from) => {
            if (!open) return null;
            const known = st.goals.get(target.id) ?? goal;
            const routing = route({ goal: known, view: viewOf(log), among, competence: cfg.competence, policy: cfg.policy, from, tried, random: cfg.random });
            const first = routing.candidates[0];
            const rejected: Record<string, number> = {};
            for (const r of routing.rejected) rejected[r.why] = (rejected[r.why] ?? 0) + 1;
            st.trace.push({
              type: 'routed',
              goal: known.id,
              to: first?.harness.declares.id ?? null,
              ...(first ? { by: first.by } : {}),
              candidates: routing.candidates.length,
              rejected,
              at: svc.now(),
            });
            // Nobody took it and nobody will. When a harness of that place exists and the request's grant bars it, that is
            // a refusal by authority: it is kept, and whoever comes after is told «not allowed» apart from «nobody does
            // that». A harness that declines input as tainted as this is not a permission refused. When somebody did take it
            // first and nobody is left, the goal went as far as it was allowed.
            if (!first && tried.size === 0) {
              const barred = (rejected.grant ?? 0) > 0;
              if (barred) deny('step', known);
              st.path.push({ goal: known.id, left: barred ? 'not_authorized' : 'no_harness' });
            }
            return first?.harness ?? null;
          },
          view: look,
          now: svc.now,
          spent: () => st.meter.total(),
          note: (event, fields) => {
            if (open) traceNote(event, fields);
          },
          propose: (draft) =>
            Effect.suspend((): Effect.Effect<Proposal> => {
              if (!open) return Effect.die(new Error('a run that has ended proposes nothing'));
              // one JSON copy, as a result handed back at the end is read: what the run kept cannot change the change
              const copied = jsonCopy(draft) as IntentDraft | typeof NOT_JSON | null | undefined;
              if (copied === NOT_JSON || typeof copied !== 'object' || copied === null || typeof copied.capability !== 'string' || typeof copied.call !== 'string') {
                // refused like a change under a name nobody declared: written down, so the run does not go on to say «solved»
                traceNote('intent_not_json');
                deny('change', goal);
                return Effect.succeed({ decision: 'refuse', why: 'not_json' });
              }
              // The kernel's part is not cut midway by a stop: a change is made and written down, or it is not made. And
              // the run does not end under it: one still in flight when the harness's program ends (started from a
              // fiber it detached) is finished before the run's bookkeeping, so the record has it and a discarded try
              // puts it back.
              let settledNow: () => void = () => {};
              const inFlight = new Promise<void>((resolve) => {
                settledNow = resolve;
              });
              proposing.add(inFlight);
              return Effect.uninterruptible(
                Effect.ensuring(
                  Effect.map(settleIntent(copied, true), (settled) => {
                    if (settled.decision === 'hold' && !heldDuring.includes(settled.id)) heldDuring.push(settled.id);
                    return settled;
                  }),
                  Effect.sync(() => {
                    proposing.delete(inFlight);
                    settledNow();
                  }),
                ),
              );
            }),
          taint: runTaint,
        };

        // 5. the run itself: however it fails (a call refused or out of bounds, a backend that threw, a defect) ends this
        // run, never the kernel. It runs on a fiber of its own with nothing in its context: what it reaches is what it was
        // handed, also when its types were forced past the compiler or it captured its fiber (the request's log, budget and
        // backends are the kernel's, never a harness's). It is bounded by the run's deadline, and stopped with the request.
        const input = { goal, view: shown, intention: intentionOf(goal, log), deadline: svc.deadline };
        const own = onFiberOfItsOwn(
          Effect.suspend(() => programOf(h.run(input, handles, ctx))),
          GRACE_MS,
        );
        const left = svc.deadline - svc.now();
        const bounded = Number.isFinite(left) && left < 2 ** 31 ? Effect.timeoutOrElse(own, { duration: Math.max(0, left), orElse: () => Effect.succeed(OUT_OF_TIME) }) : own;
        const waited = yield* Effect.exit(restore(bounded));
        // what it left running gets nothing more: no call, no run, no line in the trace; a run it started and that has not
        // ended is stopped and waited for, so what it did is put back or kept before this run's own bookkeeping
        open = false;
        close();
        yield* Effect.forEach([...children], (fiber) => stopping(fiber), { discard: true, concurrency: 'unbounded' });
        // a change it proposed and that is still being decided or made is the kernel's own work: finished, never abandoned
        if (proposing.size > 0) yield* Effect.promise(() => Promise.all([...proposing]));
        // stopped from outside (the request, or a run that started this one) or out of time: the run is out of bounds
        const exit = Exit.isSuccess(waited) && waited.value !== OUT_OF_TIME ? waited.value : null;
        /** A run that crashed or ran out of bounds: what it did in a try is put back, and its ending says which. */
        const failed = (outOfBudget: boolean, cause?: unknown): Effect.Effect<Delegated> =>
          Effect.gen(function* () {
            if (!outOfBudget) svc.log('error', 'harness.crashed', { harness: d.id }, cause);
            // a harness that fails has shown what it does on this kind of goal, as much as one that says it failed
            if (!outOfBudget && !h.parts) remember(false);
            const standing = opts.atomic ? yield* discard(log) : 0;
            return end({ status: 'residual', reason: outOfBudget ? 'budget' : 'crashed', goal }, outer, { kept: !opts.atomic, taint: meet(runTaint(), ran), ...(standing > 0 ? { standing } : {}) });
          });
        if (exit === null || Exit.isFailure(exit)) {
          // the broker's refusal is believed when this request really is out of bounds: one kept from another request is not
          const outOfBudget = exit === null || (isOutOfBounds(Option.getOrUndefined(Exit.findErrorOption(exit))) && (svc.now() >= svc.deadline || st.meter.over(cfg.limits) !== null));
          return yield* failed(outOfBudget, exit === null ? undefined : Cause.squash(exit.cause));
        }
        // What it answered, as one JSON copy: what it kept (a fiber it detached, an object it still holds) cannot change the
        // facts, the changes or the goal it handed back once the kernel read them, and a change a person says yes to is the
        // one they were shown. An answer JSON cannot hold is a crash.
        const copied = jsonCopy(exit.value);
        if (copied === NOT_JSON || typeof copied !== 'object' || copied === null) return yield* failed(false, new TypeError('a harness answers its result as JSON'));
        const result = copied as HarnessResult;

        // Steps 6 to 9 are the kernel's reading of the answer. If it throws on it (a deployment's check that throws on what
        // was written, an answer of the wrong shape), the run crashed: what its try did is put back like any crash's, and
        // the log keeps what happened, never a change left behind with no record of it.
        const reading = yield* Effect.exit(
          readAnswer({ svc, cfg, st, declares: d, goal, log, atomic: opts.atomic, runTaint, heldDuring, deniedFrom, refusedBefore, settleIntent, stamp, discard, viewOf }, result),
        );
        if (Exit.isFailure(reading)) return yield* failed(false, Cause.squash(reading.cause));
        const { outcome, kept, standing, facts, refused, held, ceiling } = reading.value;

        // 10. what it has shown: a verified success, or a failure of its own; a hand-off is neither
        if (!h.parts) {
          if (outcome.status === 'solved' && outcome.verified) remember(true);
          else if (outcome.status === 'residual' && isFailure(outcome.reason)) remember(false);
        }
        return end(outcome, outer, { kept, facts, refused, held, taint: meet(runTaint(), ran), ...(ceiling ? { ceiling } : {}), ...(standing > 0 ? { standing } : {}) });
      }),
    );
  }

  return { run, viewOf, effectDeps, carryOut };
}
