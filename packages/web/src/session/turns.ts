// A worker's conversation from its session's events: what it was told (UserPromptSubmit), what it did (its tools' hooks) and what it answered (Stop). Fleet never parses
// transcripts, so this is all there is: no words between two steps, no result of a step, and of a long prompt or answer the beginning. A hook names the tool that ended, not which
// call of it: where several of one tool were under way together, or one never said that it ended, nobody can tell them apart, and this never guesses. Pure.
import type { FleetEvent } from '@fleet/protocol';
import { CHOOSES, spelledOut } from '@fleet/protocol/browser';
import { actOf, PROMPT_CAP, REPLY_CAP, serverTool } from '../lysica/index.ts';

/**
 * `open`: since it began nothing said that a call of its tool ended. `maybe`: one of several under way did, and nothing says which. `over`: it ended, well as far as anybody said.
 * `denied`: the owner, or who may answer for them, said no in Fleet. `tool`: its whole name. `given`: what the hook says of it, as it came; `detail`: the same, to be read.
 */
export interface Step { id: number; tool: string; label: string; given: string; detail: string; state: 'open' | 'maybe' | 'over' | 'failed' | 'denied'; /** It asked to be allowed. */ asked?: boolean }
export type Turn =
  /** Nobody is recorded to have sent a worker its prompts (docs/spec.md, «Who sent a prompt»), so nobody is named. `text` null: the words were not kept. */
  | { kind: 'told'; id: number; at: string; text: string | null; cut: boolean }
  | { kind: 'answer'; id: number; at: string; text: string; cut: boolean }
  | Steps
  | { kind: 'error'; id: number; at: string; text: string };
/** What it did one after another. `failed`, `denied`: the tool of each call of these that failed, or was not allowed, where it is not known which it was. `before`: of each that failed and is none of these. */
export interface Steps { kind: 'steps'; id: number; at: string; steps: Step[]; failed: string[]; denied: string[]; before: string[] }

/** What it is at while nothing says that it did it; of any other tool its name. */
const DOING: Record<string, string> = {
  Bash: 'Running a command', Read: 'Reading a file', Write: 'Writing a file', Edit: 'Editing a file', Glob: 'Looking for files', Grep: 'Searching the code',
  WebSearch: 'Searching the web', WebFetch: 'Reading a web page', [CHOOSES]: 'Asking you to choose', Task: 'Sending a helper', Agent: 'Sending a helper',
};
/** A step in words: as done only once it ended. */
export const stepText = (s: Pick<Step, 'tool' | 'label' | 'state'>): string => (s.state === 'over' || s.state === 'failed' || !Object.hasOwn(DOING, s.tool) ? s.label : DOING[s.tool]);
/** Fleet's words are for Claude Code's own tools alone: no worker has Fleet's server (hub fleet/keeper.ts), so one it has is its repository's or its account's, also one called `fleet`. */
const labelOf = (tool: string): string => serverTool(tool) ?? spelledOut(actOf(tool).label);
/** How a question of Claude's own is told, whose no is no refusal: it was dismissed. */
export const QUESTION = labelOf(CHOOSES);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Two signs that join or part what stands beside them, as in an emoji of several or in Persian: between two characters that show they are ordinary text. */
const JOINS = /(?<=[^\s\p{Z}\p{Cc}\p{Cf}])([\u200c\u200d])(?=[^\s\p{Z}\p{Cc}\p{Cf}])/u;
/** The words of a prompt, with what cannot be seen in them spelled out as in a step (but for those two there). */
const promptText = (s: string): string => s.replace(/\r\n/g, '\n').split(JOINS).map((x, i) => (i % 2 ? x : spelledOut(x))).join('');
/** The choice that says no to a permission (`POST /api/sessions/:id/answer`). */
const DENY = 3;
/** These are given the path of a file: under the session's folder it is told by its place in it. Of a command nothing is left out. */
const OF_A_FILE: ReadonlySet<string> = new Set(['Read', 'Write', 'Edit']);
/** (Of a question of Claude's own an event has only the name of what it was given.) */
const detailOf = (tool: string, given: string, cwd: string): string =>
  tool === CHOOSES ? '' : spelledOut(OF_A_FILE.has(tool) && cwd && given.startsWith(cwd) && /^[\\/]./.test(given.slice(cwd.length)) ? given.slice(cwd.length + 1) : given);
/** An event keeps this much of what a call was given, its last character a sign that there was more (node session/signals.ts, `summarize`). */
const GIVEN_CAP = 200;
/** Whether what was answered is this call, by its words: the answer's record keeps more of them, spelled out. */
const isAbout = (given: string, summary: string): boolean =>
  summary === spelledOut(given) || (given.length === GIVEN_CAP && given.endsWith('…') && summary.startsWith(spelledOut(given.slice(0, -1))));

type At = Pick<Steps, 'id' | 'at'>;
/** The calls of one tool since none of it was under way, and how many of them ended. */
interface Under { calls: Step[]; ended: number }
const isOpen = (c: Step): boolean => c.state === 'open' || c.state === 'maybe';

/** The conversation, oldest first. Events may come twice (history plus live) and in any order. */
export function turnsFrom(events: readonly FleetEvent[], cwd = ''): Turn[] {
  const seen = new Set<number>(), out: Turn[] = [];
  let under = new Map<string, Under>();
  /** What takes back a no that the session's computer then refused, by the event that recorded it. */
  const takesBack = new Map<number, () => void>();
  const run = (at: At): Steps => {
    let last = out.at(-1);
    if (last?.kind !== 'steps') out.push(last = { kind: 'steps', ...at, steps: [], failed: [], denied: [], before: [] });
    return last;
  };
  const begins = (step: Step) => { const u = under.get(step.tool); if (u) u.calls.push(step); else under.set(step.tool, { calls: [step], ended: 0 }); };
  /** As many ended as there were: all of them did. */
  const settle = (tool: string, u: Under) => {
    if (u.ended < u.calls.length) return;
    for (const c of u.calls) if (isOpen(c)) c.state = 'over';
    under.delete(tool);
  };
  /** One of these ended, and with several nobody can tell which. */
  const oneOf = (tool: string, u: Under) => { u.ended++; for (const c of u.calls) if (isOpen(c)) c.state = 'maybe'; settle(tool, u); };
  const ends = (at: At, tool: string, failed: boolean) => {
    const u = under.get(tool);
    if (!u) { if (failed) run(at).before.push(labelOf(tool)); return; }
    if (failed) { if (u.calls.length === 1) u.calls[0].state = 'failed'; else run(at).failed.push(labelOf(tool)); }
    oneOf(tool, u);
  };
  /** The one call that asked in these words was not allowed. Where none or several did, it was one of those under way, and which is not said. */
  const denies = (at: At, tool: string, summary: string) => {
    const u = under.get(tool), then = under;
    if (!u) return;
    const about = u.calls.filter((c) => c.asked && isOpen(c) && isAbout(c.given, summary));
    if (about.length === 1) {
      const [step] = about;
      step.state = 'denied';
      u.calls = u.calls.filter((c) => c !== step);
      settle(tool, u);
      takesBack.set(at.id, () => { step.state = 'open'; if (under === then) begins(step); });
      return;
    }
    const { denied } = run(at), label = labelOf(tool), were = u.calls.filter(isOpen);
    denied.push(label);
    oneOf(tool, u);
    takesBack.set(at.id, () => {
      denied.splice(denied.indexOf(label), 1);
      u.ended--;
      for (const c of were) if (c.state === 'over') c.state = 'maybe';
      // Calls that began since are counted with these, and those of a turn that is over with none.
      const since = under.get(tool);
      if (under === then) under.set(tool, since && since !== u ? { calls: [...u.calls, ...since.calls], ended: u.ended + since.ended } : u);
    });
  };

  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const d = e.data ?? {}, tool = str(d.tool), given = str(d.input), at = { id: e.id, at: e.at };
    if (e.kind === 'hook.UserPromptSubmit') {
      const text = typeof d.prompt === 'string' ? d.prompt : null;
      under = new Map();
      out.push({ kind: 'told', ...at, text: text === null ? null : promptText(text), cut: (text?.length ?? 0) >= PROMPT_CAP });
    } else if (e.kind === 'hook.Stop' || e.kind === 'hook.StopFailure') {
      under = new Map();
      const text = str(d.lastMessage);
      if (e.kind === 'hook.StopFailure') out.push({ kind: 'error', ...at, text: str(d.message) || str(d.error) });
      else if (text.trim()) out.push({ kind: 'answer', ...at, text, cut: text.length >= REPLY_CAP });
    } else if (e.kind === 'hook.PreToolUse' && tool) {
      const step: Step = { id: e.id, tool, label: labelOf(tool), given, detail: detailOf(tool, given, cwd), state: 'open' };
      run(at).steps.push(step);
      begins(step);
    } else if (e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure') ends(at, tool, e.kind === 'hook.PostToolUseFailure');
    else if (e.kind === 'hook.PermissionRequest') {
      const step = under.get(tool)?.calls.findLast((c) => isOpen(c) && !c.asked && c.given === given);
      if (step) step.asked = true;
    } else if (e.kind === 'audit.answer' && d.choice === DENY) {
      const said = d.permission as { tool?: unknown; summary?: unknown } | null;
      denies(at, str(said?.tool), str(said?.summary));
    } else if (e.kind === 'audit.answer.refused') takesBack.get(Number(d.answer))?.();
  }
  return out;
}

/** `now`, where each turn that is as it was is the same object as in `was`: only the others are drawn again. */
export function reused(was: readonly Turn[], now: readonly Turn[]): Turn[] {
  const before = new Map(was.map((t) => [t.id, t]));
  return now.map((t) => { const old = before.get(t.id); return old && JSON.stringify(old) === JSON.stringify(t) ? old : t; });
}

/** The newest prompt and answer whole, from the session itself, where its events hold only their beginning. */
export function withWhole(turns: Turn[], { lastPrompt, lastMessage }: { lastPrompt?: string | null; lastMessage?: string | null }): Turn[] {
  const newest = (kind: 'told' | 'answer') => turns.findLastIndex((t) => t.kind === kind), told = newest('told'), answer = newest('answer');
  return turns.map((t, i) => {
    const whole = i === told ? lastPrompt && promptText(lastPrompt) : i === answer ? lastMessage : null;
    return (t.kind === 'told' || t.kind === 'answer') && t.cut && whole && whole.startsWith(t.text!) ? { ...t, text: whole, cut: false } : t;
  });
}
