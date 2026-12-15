// Harness library · `kernel/`: the same harness, deployed two ways. On its own it is a run with its own context
// (`solve`): what a front end calls, and what an eval measures. Inside another agent's loop it is a tool family of the
// agent kernel: the loop's model calls a tool, the family turns the call into a goal, runs the harness system under the
// turn's own log, budget and backends, and answers the model with the outcome, the answer and how much it is believed.
// Which of the two a deployment uses is a measurement, not a rewrite: the harness does not change.
import { type Budget, invalid, type Log, ran, type ToolFamily } from '../agent-kernel/index.ts';
import { Effect } from 'effect';
import { atLeast } from '../belief/index.ts';
import type { GoalSpec } from '../goal/index.ts';
import type { Harness } from '../unit/index.ts';
import type { Capabilities, KernelConfig, RunResult } from './solve.ts';
import { solveProgram } from './solve.ts';

/** One tool of the loop, served by a harness: how its input becomes a goal (null: the input is not one). */
export interface SkillTool<S> {
  system: Harness;
  goal(input: unknown, state: S): GoalSpec | null;
}

/** What the loop's model reads of a run: the outcome and the answer, never the log. */
export function renderResult(result: RunResult): string {
  const o = result.outcome;
  return JSON.stringify({
    status: o.status,
    ...(o.status === 'solved' ? { verified: o.verified } : {}),
    // what remains is said in the remaining goal's words only when no untrusted text had a hand in them
    ...(o.status === 'residual' ? { reason: o.reason, ...(atLeast(o.goal.taint, 'model') ? { remains: o.goal.text } : {}) } : {}),
    ...(o.status === 'suspended' ? { awaiting: o.awaiting.kind, what: o.awaiting.what } : {}),
    ...(result.answer ? { answer: result.answer.value, belief: Number(result.answer.p.toFixed(2)), ...(result.answer.conflict ? { conflict: true } : {}) } : {}),
  });
}

/**
 * Harness systems as a tool family: each tool name is served by one system. The family's call is the request's own
 * program, run in the turn's context: it asks the turn for its log, its budget, its clock, the person's stop and the
 * capabilities' backends, so a harness run inside a turn spends that turn's time, reads through that turn's ports, and
 * is interrupted with the turn.
 */
export function asToolFamily<S>(spec: {
  key: string;
  tools: Readonly<Record<string, SkillTool<S>>>;
  config(state: S): KernelConfig;
  render?(result: RunResult, state: S): string;
  onResult?(result: RunResult, state: S): void;
}): ToolFamily<S, Log | Budget | Capabilities> {
  return {
    key: spec.key,
    ports: { needs: ['log', 'budget', 'capabilities'], uses: ['clock', 'halted'] },
    owns: (name: string) => Object.hasOwn(spec.tools, name),
    run: (call, state) =>
      Effect.gen(function* () {
        const tool = Object.hasOwn(spec.tools, call.name) ? spec.tools[call.name] : undefined;
        const goal = tool?.goal(call.input, state) ?? null;
        if (!tool || !goal) return invalid('invalid_input');
        const result = yield* solveProgram(tool.system, goal, spec.config(state));
        spec.onResult?.(result, state);
        return ran((spec.render ?? renderResult)(result, state));
      }),
  };
}
