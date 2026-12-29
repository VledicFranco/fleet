// A worker's conversation from its session's events: what it was told (UserPromptSubmit), what it did (its tools' hooks), what it said between two steps (MessageDisplay, ADR-043) and
// what it answered (Stop); and from what Claude writes just now (`words`), which no event has yet. Fleet never parses transcripts, so this is all there is: no result of a step, and
// of a long prompt or answer the beginning. A hook names the tool that ended, not which call of it: where several of one tool were under way together, or one never said that it
// ended, nobody can tell them apart, and this never guesses. Pure.
import type { FleetEvent, Reported, Words, WordsMarks } from '@fleet/protocol';
import { CHOOSES, reportText, spelledOut, withoutPictures, WORDS_KEPT } from '@fleet/protocol/browser';
import { actOf, PROMPT_CAP, REPLY_CAP, serverTool } from '../lysica/index.ts';

/**
 * `open`: since it began nothing said that a call of its tool ended. `maybe`: one of several under way did, and nothing says which. `over`: it ended, well as far as anybody said.
 * `denied`: the owner, or who may answer for them, said no in Fleet. `tool`: its whole name. `given`: what the hook says of it, as it came; `detail`: the same, to be read.
 */
export interface Step { id: number; tool: string; label: string; given: string; detail: string; state: 'open' | 'maybe' | 'over' | 'failed' | 'denied'; /** It asked to be allowed. */ asked?: boolean }
export type Turn =
  /** Nobody is recorded to have sent a worker its prompts (docs/spec.md, «Who sent a prompt»), so nobody is named. `text` null: the words were not kept. */
  | { kind: 'told'; id: number; at: string; text: string | null; /** How many went with it (ADR-044): `text` is without what stands for them. */ pictures?: number; cut: boolean }
  /** A turn that Claude Code began by itself, as what works in the background reported (`from`), another session's message included: nobody's prompt. */
  | { kind: 'report'; id: number; at: string; from: Reported[]; text: string; cut: boolean }
  /** `of`: the message it is, where its words came while it was written: it has their place, and began at `at`. */
  | { kind: 'answer'; id: number; at: string; text: string; cut: boolean; of?: string }
  /** What it said between two steps, or (`live`) says now: the last of a turn becomes the answer, with the same `id` and `of`. `last`: of this turn no more is kept. */
  | ({ kind: 'says'; id: number; at: string; text: string; of?: string; live?: true; last?: true } & WordsMarks)
  | Steps
  | { kind: 'error'; id: number; at: string; text: string };
/** What it did one after another. `failed`, `denied`: the tool of each call of these that failed, or was not allowed, where it is not known which it was; `wide`: one in a row above may be meant too. `before`: of each that failed and is none of these. */
export interface Steps { kind: 'steps'; id: number; at: string; steps: Step[]; failed: string[]; denied: string[]; before: string[]; wide?: true }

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

/** What the event of a prompt says reported there, as its session's computer read it. Null: it is a prompt; so is one that Fleet has on record as sent (`sent`), whatever its words. */
const reportOf = (d: FleetEvent['data'], sent: ReadonlySet<string>): Reported[] | null =>
  (Array.isArray(d.reported) && d.reported.length > 0 && !sent.has(str(d.prompt).trim()) ? d.reported as Reported[] : null);

type At = Pick<Steps, 'id' | 'at'>;
/** The calls of one tool since none of it was under way, and how many of them ended. */
interface Under { calls: Step[]; ended: number }
const isOpen = (c: Step): boolean => c.state === 'open' || c.state === 'maybe';

/** What ends the turn that words belong to: they are its answer then, or filed. */
const OVER: ReadonlySet<string> = new Set(['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit', 'session.started', 'session.exited']);
const isOver = (e: FleetEvent): boolean => OVER.has(e.kind) && e.data?.aside !== true;
const isHook = (e: FleetEvent): boolean => e.kind.startsWith('hook.') && e.kind !== WORDS_KEPT;
/** What stands before the event at `place`, right behind the hook before it: Claude's words, or an answer that came with them. */
interface Placed { place: number; turn: Extract<Turn, { kind: 'says' | 'answer' }> }

/**
 * Claude's words, each with its place: before the first hook of its turn that is no earlier than they are, on its computer's clock (node session/words.ts says when that is). Its
 * `id` is one between that of the hook before it and the next, and the same while it is written, once it is filed and as the answer: nothing of it is drawn anew.
 * It has another where the page hears only later of a hook before it (its history comes after what is written now), or where the node puts it elsewhere, once it knows which calls were
 * one message: `of`, the message it is, says that it is the same line.
 */
function placed(all: readonly FleetEvent[], words: readonly Words[]): Placed[] {
  const out: Placed[] = [], taken = new Map<number, number>();
  // One that went on after it was filed, under a prompt that was taken in the middle of it, is filed again, whole; one that turned out to be the answer is that alone.
  const kept = new Map<unknown, FleetEvent>(), answers = new Set(all.filter((e) => e.kind === 'hook.Stop').map((e) => (e.data?.said as { id?: unknown } | undefined)?.id));
  // (Or filed again at an earlier place, once its computer knew that: only what is later than all of these went on.)
  const latest = new Map<unknown, string>(), keptAt = (e: FleetEvent) => str(e.data?.at) || e.at;
  for (const e of all) if (e.kind === WORDS_KEPT) { const id = e.data?.id, at = latest.get(id) ?? ''; kept.set(id, e); latest.set(id, keptAt(e) > at ? keptAt(e) : at); }
  const goesOn = (w: Words) => w.at > (latest.get(w.id) ?? '');
  const put = (from: number, turn: Placed['turn']) => {
    let k = from - 1;
    while (k >= 0 && !(isHook(all[k]) && (all[k].kind === 'hook.UserPromptSubmit' || all[k].at < turn.at))) k--;
    out.push({ place: k + 1, turn: { ...turn, id: k >= 0 ? all[k].id : turn.id } });
  };
  /** Messages that have their answer: a computer that died between telling of one and forgetting it tells it again, as another event. */
  const answered = new Set<string>();
  all.forEach((e, i) => {
    const d = e.data ?? {}, said = d.said as { id?: unknown; at?: unknown } | undefined, text = str(d.text);
    if (e.kind === WORDS_KEPT && text.trim()) {
      const at = keptAt(e), whole = d.cut === true ? words.find((w) => w.id === d.id && w.text.startsWith(text)) : undefined;
      if (kept.get(d.id) !== e || answers.has(d.id) || words.some((w) => w.id === d.id && goesOn(w))) return;
      put(i, { kind: 'says', id: e.id, at, of: str(d.id), text: whole?.text ?? text, ...(d.cut === true && (!whole || whole.cut) && { cut: true }), ...(d.lost === true && { lost: true }), ...(d.stopped === true && { stopped: true }), ...(d.last === true && { last: true as const }) });
    } else if (e.kind === 'hook.Stop' && str(d.lastMessage).trim()) {
      const answer = { kind: 'answer' as const, id: e.id, at: e.at, text: str(d.lastMessage), cut: str(d.lastMessage).length >= REPLY_CAP };
      const of = str(said?.id);
      if (of && answered.has(of)) return;
      answered.add(of);
      if (str(said?.at)) put(i, { ...answer, at: str(said?.at), of }); else out.push({ place: i, turn: answer });
    }
  });
  for (const w of words) {
    const { id, at, text, cut, lost, stopped } = w;
    if (!goesOn(w) || answers.has(id) || all.some((e) => isOver(e) && e.at >= at)) continue;
    put(all.length, { kind: 'says', id: all.at(-1)?.id ?? 0, at, of: id, text, live: true, ...(cut && { cut }), ...(lost && { lost }), ...(stopped && { stopped }) });
  }
  // Those between the same two hooks stand in the order they were said, and have a number each.
  for (const { turn } of out.sort((a, b) => a.place - b.place || (a.turn.at < b.turn.at ? -1 : a.turn.at > b.turn.at ? 1 : 0))) {
    if (turn.kind === 'answer' && turn.of === undefined) continue;
    const n = (taken.get(turn.id) ?? 0) + 1;
    taken.set(turn.id, n);
    turn.id += n / 1000;
  }
  return out;
}

/** The conversation, oldest first. Events may come twice (history plus live) and in any order. */
export function turnsFrom(events: readonly FleetEvent[], cwd = '', words: readonly Words[] = []): Turn[] {
  const out: Turn[] = [], all = [...new Map(events.map((e) => [e.id, e])).values()].sort((a, b) => a.id - b.id), said = placed(all, words);
  const sent = new Set(all.filter((e) => e.kind === 'audit.prompt' && !e.data?.refused).map((e) => str(e.data?.text).trim()));
  let under = new Map<string, Under>();
  /** What takes back a no that the session's computer then refused, by the event that recorded it. */
  const takesBack = new Map<number, () => void>();
  const run = (at: At): Steps => {
    let last = out.at(-1);
    if (last?.kind !== 'steps') out.push(last = { kind: 'steps', ...at, steps: [], failed: [], denied: [], before: [] });
    return last;
  };
  /** The row of the last of these calls: what is not known of them is said there. */
  const rowOf = (u: Under): Steps => {
    const row = out.findLast((t): t is Steps => t.kind === 'steps' && t.steps.includes(u.calls.at(-1)!))!;
    if (u.calls.some((c) => isOpen(c) && !row.steps.includes(c))) row.wide = true;
    return row;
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
    if (failed) { if (u.calls.length === 1) u.calls[0].state = 'failed'; else rowOf(u).failed.push(labelOf(tool)); }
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
    const { denied } = rowOf(u), label = labelOf(tool), were = u.calls.filter(isOpen);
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

  let next = 0;
  const speaks = (place: number) => { for (; said[next]?.place === place; next++) out.push(said[next].turn); };
  for (const [i, e] of all.entries()) {
    speaks(i);
    const d = e.data ?? {}, tool = str(d.tool), given = str(d.input), at = { id: e.id, at: e.at };
    if (e.kind === 'hook.UserPromptSubmit') {
      const text = typeof d.prompt === 'string' ? d.prompt : null, from = reportOf(d, sent);
      under = new Map();
      if (from && text) out.push({ kind: 'report', ...at, from, text: promptText(reportText(text)), cut: text.length >= PROMPT_CAP });
      else out.push({ kind: 'told', ...at, ...toldOf(text), cut: (text?.length ?? 0) >= PROMPT_CAP });
    } else if (e.kind === 'hook.Stop' || e.kind === 'hook.StopFailure') {
      under = new Map(); // (its answer: `placed`)
      if (e.kind === 'hook.StopFailure') out.push({ kind: 'error', ...at, text: str(d.message) || str(d.error) });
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
  speaks(all.length);
  return out;
}

/** `now`, where each turn that is as it was is the same object as in `was`: only the others are drawn again. */
export function reused(was: readonly Turn[], now: readonly Turn[]): Turn[] {
  const before = new Map(was.map((t) => [t.id, t]));
  return now.map((t) => { const old = before.get(t.id); return old && JSON.stringify(old) === JSON.stringify(t) ? old : t; });
}

/** A prompt's words as they are shown, and how many pictures went with it. */
function toldOf(prompt: string | null): { text: string | null; pictures?: number } {
  if (prompt === null) return { text: null };
  const { pictures, words } = withoutPictures(prompt);
  return { text: promptText(words), ...(pictures ? { pictures } : {}) };
}

/** The newest prompt and answer whole, from the session itself, where its events hold only their beginning. Until the session is here with it, an answer is as long as its words were while it was written. */
export function withWhole(turns: Turn[], { lastPrompt, lastMessage }: { lastPrompt?: string | null; lastMessage?: string | null }, words: readonly Words[] = []): Turn[] {
  const told = turns.findLastIndex((t) => t.kind === 'told' || t.kind === 'report'), answer = turns.findLastIndex((t) => t.kind === 'answer');
  return turns.map((t, i) => {
    const whole = i === told ? lastPrompt && (t.kind === 'report' ? promptText(reportText(lastPrompt)) : toldOf(lastPrompt).text) : i === answer ? lastMessage : null;
    if ((t.kind !== 'told' && t.kind !== 'report' && t.kind !== 'answer') || !t.cut) return t;
    if (whole && whole.startsWith(t.text!)) return { ...t, text: whole, cut: false };
    const written = t.kind === 'answer' && t.of !== undefined ? words.find((w) => w.id === t.of) : undefined;
    return written?.text.startsWith(t.text!) ? { ...t, text: written.text, cut: written.cut === true } : t;
  });
}
