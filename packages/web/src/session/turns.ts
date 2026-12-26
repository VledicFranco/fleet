// A worker's conversation from its session's events: what it was told (UserPromptSubmit), what it did (its tools' hooks) and what it answered (Stop). Fleet never parses
// transcripts, so this is all there is: no words between two steps, no result of a step, and of a long prompt or answer the beginning. A hook names the tool that ended, not which
// call of it: where several of one tool were under way together nobody can tell them apart, and this never guesses. Pure.
import type { FleetEvent } from '@fleet/protocol';
import { actOf, bareTool, PROMPT_CAP, REPLY_CAP } from '../lysica/index.ts';

/** `open`: nothing said that it ended. `over`: it ended, well as far as anybody said. `denied`: the owner, or who may answer for them, said no in Fleet. */
export interface Step { id: number; tool: string; label: string; detail: string; state: 'open' | 'over' | 'failed' | 'denied'; /** It asked to be allowed. */ asked?: boolean }
export type Turn =
  /** Nobody is recorded to have sent a worker its prompts (docs/spec.md, «Who sent a prompt»), so nobody is named. `text` null: the words were not kept. */
  | { kind: 'told'; id: number; at: string; text: string | null; cut: boolean }
  | { kind: 'answer'; id: number; at: string; text: string; cut: boolean }
  /** What it did one after another. `failed`: the tools of which one failed, where it is not known which call it was. */
  | { kind: 'steps'; id: number; at: string; steps: Step[]; failed: string[] }
  | { kind: 'error'; id: number; at: string; text: string };

/** What it is at while nothing says that it did it; of any other tool its name. */
const DOING: Record<string, string> = {
  Bash: 'Running a command', Read: 'Reading a file', Write: 'Writing a file', Edit: 'Editing a file', Glob: 'Looking for files', Grep: 'Searching the code',
  WebSearch: 'Searching the web', WebFetch: 'Reading a web page', Task: 'Sending a helper', Agent: 'Sending a helper',
};
/** A step in words: as done only once it ended. */
export const stepText = (s: Pick<Step, 'tool' | 'label' | 'state'>): string => (s.state === 'over' || s.state === 'failed' || !Object.hasOwn(DOING, s.tool) ? s.label : DOING[s.tool]);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The choice that says no to a permission (`POST /api/sessions/:id/answer`). */
const DENY = 3;

/** The conversation, oldest first. Events may come twice (history plus live) and in any order. */
export function turnsFrom(events: readonly FleetEvent[], cwd = ''): Turn[] {
  const seen = new Set<number>(), out: Turn[] = [];
  /** The calls of each tool since none of it was under way, and how many of them ended. */
  let under = new Map<string, { calls: Step[]; ended: number }>();
  const denied = new Map<number, Step>();
  const run = () => { const last = out.at(-1); return last?.kind === 'steps' ? last : null; };
  const begins = (step: Step) => { const u = under.get(step.tool); if (u) u.calls.push(step); else under.set(step.tool, { calls: [step], ended: 0 }); };
  const ends = (e: FleetEvent, tool: string, failed: boolean) => {
    const u = under.get(tool);
    if (u?.calls.length === 1) u.calls[0].state = failed ? 'failed' : 'over';
    else if (failed) { let r = run(); if (!r) out.push(r = { kind: 'steps', id: e.id, at: e.at, steps: [], failed: [] }); r.failed.push(actOf(tool).label); }
    if (u) { u.ended++; settle(tool); }
  };
  /** As many ended as there were: all of them did. */
  const settle = (tool: string) => {
    const u = under.get(tool)!;
    if (u.ended < u.calls.length) return;
    for (const c of u.calls) if (c.state === 'open') c.state = 'over';
    under.delete(tool);
  };

  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const d = e.data ?? {}, tool = bareTool(str(d.tool)), at = { id: e.id, at: e.at };
    if (e.kind === 'hook.UserPromptSubmit') {
      const text = typeof d.prompt === 'string' ? d.prompt : null;
      under = new Map();
      out.push({ kind: 'told', ...at, text, cut: (text?.length ?? 0) >= PROMPT_CAP });
    } else if (e.kind === 'hook.Stop' || e.kind === 'hook.StopFailure') {
      under = new Map();
      const text = str(d.lastMessage);
      if (e.kind === 'hook.StopFailure') out.push({ kind: 'error', ...at, text: str(d.message) || str(d.error) });
      else if (text.trim()) out.push({ kind: 'answer', ...at, text, cut: text.length >= REPLY_CAP });
    } else if (e.kind === 'hook.PreToolUse' && tool) {
      const step: Step = { id: e.id, tool, label: actOf(tool).label, detail: within(str(d.input), cwd), state: 'open' }, r = run();
      if (r) r.steps.push(step); else out.push({ kind: 'steps', ...at, steps: [step], failed: [] });
      begins(step);
    } else if (e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure') ends(e, tool, e.kind === 'hook.PostToolUseFailure');
    else if (e.kind === 'hook.PermissionRequest') {
      const step = under.get(tool)?.calls.findLast((c) => c.state === 'open' && !c.asked && c.detail === within(str(d.input), cwd));
      if (step) step.asked = true;
    } else if (e.kind === 'audit.answer' && d.choice === DENY) {
      const said = bareTool(str((d.permission as { tool?: unknown } | null)?.tool)), step = under.get(said)?.calls.findLast((c) => c.asked && c.state === 'open');
      if (step) { step.state = 'denied'; denied.set(e.id, step); under.get(said)!.calls = under.get(said)!.calls.filter((c) => c !== step); settle(said); }
    } else if (e.kind === 'audit.answer.refused') {
      const step = denied.get(Number(d.answer));
      if (step) { step.state = 'open'; begins(step); }
    }
  }
  return out;
}

/** A file under the session's own folder, by its place in it. */
const within = (detail: string, cwd: string): string => (cwd && detail.startsWith(cwd) && /^[\\/]./.test(detail.slice(cwd.length)) ? detail.slice(cwd.length + 1) : detail);

/** The newest prompt and answer whole, from the session itself, where its events hold only their beginning. */
export function withWhole(turns: Turn[], { lastPrompt, lastMessage }: { lastPrompt?: string | null; lastMessage?: string | null }): Turn[] {
  const newest = (kind: 'told' | 'answer') => turns.findLastIndex((t) => t.kind === kind), told = newest('told'), answer = newest('answer');
  return turns.map((t, i) => {
    const whole = i === told ? lastPrompt : i === answer ? lastMessage : null;
    return (t.kind === 'told' || t.kind === 'answer') && t.cut && whole && whole.startsWith(t.text!) ? { ...t, text: whole, cut: false } : t;
  });
}
