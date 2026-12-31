// Lysica's conversation, from her session's events: what the owner said and what Fleet told her (UserPromptSubmit, by the
// hub's record of who sent it), what she did (PreToolUse: orders to workers, studio work) and what she answered (Stop), and a message
// of the owner's that was refused with nothing typed (the hub's audit of it), as the page that sent it may have been gone by then.
// What came of a question of hers only the hub knows (asked.ts).
// Fleet never parses transcripts; the hooks already say all of it. Also the text helpers the thread and her voice
// need: safe markdown blocks, what goes with words that were said, speech text, speech chunks. Pure.
import type { FleetEvent } from '@fleet/protocol';
import { EVENTS_NOTE, IDLE_NOTE, NOTE_FROM_FLEET, promptMadeOf, promptWords, RESTART_NOTE, spelledOut, TASKS_NOTE } from '@fleet/protocol/browser';
import { inline, type Inline } from '../kit/index.ts';
import { ASKS, questions, type Act, type ActIcon } from './asked.ts';
import { parseElement, type El } from './elements/index.ts';

/** The node keeps a prompt's first 2000 and a reply's first 4000 characters in its hook events (node/session/signals.ts). */
export const PROMPT_CAP = 2000;
export const REPLY_CAP = 4000;

export type ThreadItem =
  | { kind: 'you'; id: number; at: string; text: string; cut?: boolean }
  | { kind: 'her'; id: number; at: string; text: string; cut?: boolean; /** This page has it from the hub alone, with nothing of what was said around it (over.ts, `whole`). */ given?: true }
  | Act
  | { kind: 'ask'; id: number; at: string; tool: string; detail: string }
  /** What Fleet itself told her, by the hub's record (a release, that a card of hers ended, that outside events wait, a rotation's resume prompt). */
  | { kind: 'note'; id: number; at: string; text: string; cut?: boolean; /** It brought her the owner's answer to a decision card, by the hub's record: the chosen option's label, '' when the note was cut before it. */ answer?: string }
  /** What she sent into her own session with her own credential, by the hub's record. */
  | { kind: 'hers'; id: number; at: string; text: string; cut?: boolean }
  /** What nobody is recorded to have sent through Fleet (keys typed in her terminal, an agent's report, another session's message), word for word. */
  | { kind: 'unsigned'; id: number; at: string; text: string; cut?: boolean }
  | { kind: 'error'; id: number; at: string; text: string };

const ACTS: Record<string, [string, ActIcon]> = {
  fleet_status: ['Looked over the fleet', 'fleet'],
  fleet_list_sessions: ['Checked the sessions', 'fleet'],
  fleet_spawn: ['Started a worker', 'spawn'],
  fleet_send_prompt: ['Gave orders', 'order'],
  fleet_wait: ['Waited on a worker', 'wait'],
  fleet_read_screen: ['Read a screen', 'read'],
  fleet_last_message: ['Read a report', 'read'],
  fleet_browser_look: ['Read a page in a browser', 'read'],
  fleet_answer_permission: ['Answered a permission', 'order'],
  fleet_interrupt: ['Interrupted a worker', 'stop'],
  fleet_keys: ['Pressed keys', 'order'],
  fleet_handoff: ['Moved to another account', 'swap'],
  fleet_probe_usage: ['Checked usage', 'fleet'],
  fleet_kill: ['Stopped a worker', 'stop'],
  fleet_release: ['Released Fleet', 'fleet'],
  fleet_events: ['Looked at what came from outside', 'read'], fleet_event_triage: ['Settled something from outside', 'order'],
  fleet_card_ask: ['Went to ask you', 'order'], fleet_card: ['Read a decision card', 'read'],
  fleet_workstreams: ['Looked over the work', 'fleet'], fleet_workstream: ['Looked at a workstream', 'read'],
  fleet_workstream_open: ['Opened a workstream', 'order'], fleet_workstream_add: ['Noted what happened', 'order'],
  fleet_workstream_next: ['Set the next step', 'order'], fleet_workstream_close: ['Closed a workstream', 'order'], fleet_workstream_reopen: ['Reopened a workstream', 'order'],
  fleet_health: ['Checked the computers', 'read'],
  fleet_counts: ['Checked what fails', 'read'], fleet_digest: ['Read where things stand', 'read'], fleet_connections: ['Looked at your accounts', 'read'],
  fleet_rules: ['Looked at your rules', 'read'], fleet_rule_take_back: ['Took back a rule of yours', 'order'],
  fleet_idle: ['Looked at who stands still', 'fleet'], fleet_idle_leave: ['Left a worker as it is', 'wait'],
  fleet_tasks: ['Checked the tasks', 'fleet'], fleet_task: ['Checked a task', 'read'], fleet_task_brief: ['Read what a task asks for', 'read'],
  fleet_task_start: ['Started a task', 'spawn'], fleet_task_cancel: ['Canceled a task', 'stop'],
  memory_search: ['Searched the memory', 'search'], memory_facts: ['Read what is remembered', 'read'],
  memory_remember: ['Remembered something', 'order'], memory_forget: ['Forgot something', 'order'],
  vault_list: ['Looked for a secret', 'read'], vault_read: ['Read a secret', 'read'],
  board_pin: ['Pinned a card', 'order'], board_unpin: ['Took a card down', 'order'],
  gemini_design_image: ['Painted a picture', 'paint'],
  gemini_edit_image: ['Retouched a picture', 'paint'],
  gemini_look: ['Looked closely', 'look'],
  gemini_search: ['Searched the web', 'search'],
  gemini_gallery: ['Opened the gallery', 'look'],
  Bash: ['Ran a command', 'tool'], Read: ['Read a file', 'read'], Write: ['Wrote a file', 'tool'], Edit: ['Edited a file', 'tool'],
  WebSearch: ['Searched the web', 'search'], WebFetch: ['Read a web page', 'search'], Task: ['Sent a helper', 'spawn'], Agent: ['Sent a helper', 'spawn'],
  AskUserQuestion: ['Asked you to choose', 'tool'], Glob: ['Looked for files', 'read'], Grep: ['Searched the code', 'read'],
};

/** A tool of Fleet's own server without that prefix (`mcp__fleet__fleet_spawn` → `fleet_spawn`). Any other name stays whole: a repository names its servers and their tools as it likes. */
export const bareTool = (tool: string): string => tool.replace(/^mcp__fleet__(?=[a-z])/, '');
/** A tool of an MCP server in its server's own words, or null for a tool of Claude Code's. */
export function serverTool(tool: string): string | null {
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
  return name === undefined ? null : spelledOut(`${server}: ${name}`.replace(/_/g, ' '));
}

export function actOf(tool: string): { label: string; icon: ActIcon } {
  const name = bareTool(tool);
  const [label, icon] = Object.hasOwn(ACTS, name) ? ACTS[name] : [serverTool(name) ?? name.replace(/_/g, ' '), 'tool' as ActIcon];
  return { label, icon };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The chosen option's label as either of the hub's notes quotes it (hub cards/words.ts), whose quotes hold no « or » of their own,
 * without the mark they put before an @ that starts a word (`quotedInNote`). The card's words, not Fleet's. */
const chosenIn = (note: string): string => (/(?:»; that option |^The owner chose, on \S+: )«([^»]*)»/m.exec(note)?.[1] ?? '').replace(/(^|\s)\\@(?=\S)/g, '$1@');

/**
 * A prompt she took, by whom the hub's record says sent it (its event's `sentBy`, hub fleet/prompts.ts), never by what its words
 * claim: the owner's credential (`human`), Fleet itself (`system`, a note), hers (`supervisor`), or nobody through Fleet (`null`,
 * or a sender this page does not know). An event an older hub recorded has no `sentBy`: the owner's, as it always showed, unless
 * it holds Fleet's mark, which anyone may type or quote.
 */
function promptItem(e: FleetEvent, prompt: string, sentBy: unknown, answer: unknown): ThreadItem {
  const at = { id: e.id, at: e.at, ...(prompt.length >= PROMPT_CAP ? { cut: true } : {}) };
  if (sentBy === 'system') return { kind: 'note', ...at, text: prompt.startsWith(NOTE_FROM_FLEET) ? prompt.slice(NOTE_FROM_FLEET.length) : prompt, ...(answer ? { answer: chosenIn(prompt) } : {}) };
  if (sentBy === 'human' || (sentBy === undefined && !prompt.includes(NOTE_FROM_FLEET))) return { kind: 'you', ...at, text: prompt };
  return { kind: sentBy === 'supervisor' ? 'hers' : 'unsigned', ...at, text: prompt };
}

/** A prompt she took, whoever sent it. */
export const isPrompt = (i: ThreadItem): i is Extract<ThreadItem, { kind: 'you' | 'note' | 'hers' | 'unsigned' }> =>
  i.kind === 'you' || i.kind === 'note' || i.kind === 'hers' || i.kind === 'unsigned';

/**
 * A message of the owner's on its way to her: «sending…» until her session takes it. `id`: this send's own, never its words (the same
 * words sent twice wait as two, each for its own end). `after`: the newest event this page had as it was sent, of any session (the hub
 * numbers them all in one row), so also while her history is on its way; only a prompt after that can be made of it. `at`: when it was sent. `read: 'fleets'`: its words stood as whole lines of a note of Fleet's she took, so she read them as Fleet's, never
 * as the owner's (her charter: a note is never the owner speaking). `resends`: the entry read so that this send took the place of.
 * Her computer types no prompt beside a note on its way (node session/note.ts); an older one, or a hub whose wait ran out, can let the
 * two go in as one.
 */
export interface Pending { id: number; text: string; after: number; at?: number; read?: 'fleets'; resends?: Pending }

/**
 * What waits by the numbers of a hub's log that went back (a backup restored; data/ws.ts `LogBack`): one sent before the page saw that waits for a prompt after the last
 * event both have, for what comes now is numbered on from there. One sent later has its number from this log. Unchanged ones are the same objects, and with none changed it is `pending`.
 */
export function renumbered(pending: readonly Pending[], back: { to: number; at: number } | null): readonly Pending[] {
  const old = (p: Pending) => back !== null && (p.at ?? 0) < back.at && p.after > back.to;
  return pending.some(old) ? pending.map((p) => (old(p) ? { ...p, after: back!.to } : p)) : pending;
}

/** Whether these words stand as whole lines of a note she took: one or more of its lines, one after another, are those words and no more. */
function inNote(text: string, note: Extract<ThreadItem, { kind: 'note' }>): boolean {
  const words = promptWords(text);
  const lines = note.text.split('\n');
  if (note.cut) lines.pop(); // the beginning of a line only, or of a paste's mark
  for (let a = 0; a < lines.length; a++) {
    for (let b = a + 1; b <= lines.length; b++) {
      const run = promptWords(lines.slice(a, b).join('\n'));
      if (run === words) return words !== '';
      if (run.length > words.length) break;
    }
  }
  return false;
}

/**
 * What the owner sent that her session has not taken as theirs yet. Each prompt after one was sent takes the messages it is made of, by
 * the rule the hub tells who sent it by (@fleet/protocol `promptMadeOf`): as words, a long paste's marks and what prints as nothing
 * aside; messages that waited for her turn go in as one, one per line, the longest first, each once. A record the node cut at
 * PROMPT_CAP ends with the beginning of one. Taken is taken whoever the hub records as its sender: one whose sender it could not keep
 * is nobody's (`unsigned`), and still arrived. A note of Fleet's takes none: a message whose words stand as whole lines in one is
 * `read: 'fleets'`, and no later prompt of hers is made of it, as the hub took its words with the note (hub fleet/prompts.ts): it waits
 * only to be sent again as the owner's (`withSent`). Unchanged ones are the same objects, and with none changed it is `pending` itself.
 */
export function stillPending(pending: readonly Pending[], items: readonly ThreadItem[]): readonly Pending[] {
  let left = [...pending];
  for (const i of items) {
    if (!isPrompt(i)) continue;
    const since = left.filter((p) => !p.read && p.after < i.id);
    if (i.kind === 'note') left = left.map((p) => (since.includes(p) && inNote(p.text, i) ? { ...p, read: 'fleets' } : p));
    else for (const t of promptMadeOf(i.text, since, (p) => promptWords(p.text), { cut: i.text.length >= PROMPT_CAP }) ?? []) left.splice(left.indexOf(t), 1);
  }
  return left.length === pending.length && left.every((p, k) => p === pending[k]) ? pending : left;
}

/**
 * What waits once the owner sent `mine`: words she read inside a note of Fleet's, sent again («Send as yours», or typed), take the place
 * of the first entry read so; any other send waits beside what waits, the same words too (both may go in as one prompt, or each fail).
 */
export function withSent(pending: readonly Pending[], mine: Pending): Pending[] {
  const at = pending.findIndex((p) => p.read === 'fleets' && p.text === mine.text);
  return at < 0 ? [...pending, mine] : pending.map((p, k) => (k === at ? { ...mine, resends: p } : p));
}

/** What waits once the send `id` failed: that send is gone, and the entry it took the place of is back. One her session took stays taken. */
export const withUnsent = (pending: readonly Pending[], id: number): Pending[] =>
  pending.flatMap((p) => (p.id !== id ? [p] : p.resends ? [p.resends] : []));

/** The newest of these events, or of the conversation's, or 0. */
export const newestId = (items: readonly { id: number }[]): number => items.reduce((m, i) => Math.max(m, i.id), 0);

/** The conversation, oldest first. Events may come twice (history plus live) and in any order, and with hers those of UNDER_RULE, whose worker `nameOf` names. */
export function threadFrom(events: FleetEvent[], nameOf: (worker?: string | null) => string | undefined = () => undefined): ThreadItem[] {
  const seen = new Set<number>();
  const out: ThreadItem[] = [], asked = questions(out, nameOf);
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const d = e.data ?? {}, tool = bareTool(str(d.tool));
    if (asked.heard(e, tool)) continue;
    if (e.kind === 'hook.UserPromptSubmit') { if (str(d.prompt).trim()) out.push(promptItem(e, str(d.prompt), d.sentBy, d.ownerAnswer)); }
    else if (e.kind === 'hook.Stop' && str(d.lastMessage).trim()) out.push({ kind: 'her', id: e.id, at: e.at, text: str(d.lastMessage), ...(str(d.lastMessage).length >= REPLY_CAP ? { cut: true } : {}) });
    else if (e.kind === 'hook.PreToolUse' && tool) {
      const act: Act = { kind: 'act', id: e.id, at: e.at, tool, ...actOf(tool), detail: str(d.input) };
      if (tool !== ASKS || asked.begins(act)) out.push(act);
    }
    else if (e.kind === 'hook.PermissionRequest') out.push({ kind: 'ask', id: e.id, at: e.at, tool, detail: str(d.input) });
    else if (e.kind === 'hook.StopFailure') out.push({ kind: 'error', id: e.id, at: e.at, text: str(d.message) || str(d.error) || 'Her turn stopped with an error.' });
    else if (e.kind === 'audit.prompt' && e.actor === 'human' && str(d.refused)) out.push({ kind: 'error', id: e.id, at: e.at, text: `Your message${str(d.text) ? ` «${str(d.text)}»` : ''} was not sent: ${str(d.refused)}` });
  }
  return out;
}

/**
 * The thread without what this page said already (UX.md rule 14): the hub's records of the refusals it said in their toasts, each named by
 * the hub's answer to its send (`refusedEvent`). Any other page shows them, and this one once reloaded: the page that sent it may be gone by then.
 */
export function withoutToasted(items: ThreadItem[], toasted: readonly number[]): ThreadItem[] {
  return toasted.length ? items.filter((i) => i.kind !== 'error' || !toasted.includes(i.id)) : items;
}

/** The hub's record of a refused message that its answer names (`refusedEvent`), or null: refused before one was written, or by a hub that names none. */
export function refusedEvent(body: unknown): number | null {
  const id = body !== null && typeof body === 'object' ? (body as { refusedEvent?: unknown }).refusedEvent : null;
  return typeof id === 'number' ? id : null;
}

/** Whose words the one line to her holds, in her conversation (data `useDraft`, `sendPrompt`). */
export const LINE = 'lysica';

/** What a toast says when a message did not reach her; the reason stands under it. */
export const UNSENT = 'Your message was not sent';
/** The same where nobody can tell whether it arrived: what is not known is not said. */
export const UNHEARD = 'Nobody can tell whether your message arrived';
/** Under it; a sticker is picked again, and does not come back. */
export const noAnswer = (back: boolean): string => `${back ? 'It is back in the line. ' : ''}Look at what she does before you send it again.`;

/** The newest reply's id, or 0. */
export const lastReplyId = (items: ThreadItem[]): number => items.reduce((m, i) => (i.kind === 'her' ? Math.max(m, i.id) : m), 0);

/** Whether she took this note of Fleet's, by the hub's record of who sent it and whole, so with nothing of the owner's behind it. */
const isNote = (i: ThreadItem, note: { begins: string; ends: string }): boolean =>
  i.kind === 'note' && `${NOTE_FROM_FLEET}${i.text}`.startsWith(note.begins) && i.text.trimEnd().endsWith(note.ends);

/**
 * Whether nobody asked for this reply: what she took last before it is Fleet's note that outside events wait (E-12) or that workers stand still (ADR-038). After the note that
 * a restart of her computer cut her turn, it is what that turn was on. It stands in her conversation, and is not said.
 */
export function unasked(items: readonly ThreadItem[], reply: number): boolean {
  const asked = askedFor(items, reply);
  return asked !== undefined && (isNote(asked, EVENTS_NOTE) || isNote(asked, IDLE_NOTE));
}
/** What she said of work of hers that ended (A-25), as far as this page holds it: her first words after each of Fleet's notes on it, as the hub finds them (hub tasks/told.ts, `endedWork`). */
export function onEndedWork(items: readonly ThreadItem[]): Extract<ThreadItem, { kind: 'her' }>[] {
  let told = false;
  return items.filter((i): i is Extract<ThreadItem, { kind: 'her' }> => {
    if (isPrompt(i)) { if (!isNote(i, RESTART_NOTE)) told = isNote(i, i.cut ? { ...TASKS_NOTE, ends: '' } : TASKS_NOTE); return false; } // one on many tasks is longer than what the node keeps of it
    const first = told && i.kind === 'her';
    if (first) told = false;
    return first;
  });
}
/** Whether somebody asked for this reply, as far as this page holds it: what she took last before it is here, and is no such note. Only then is it laid over her line. */
export function wanted(items: readonly ThreadItem[], reply: number): boolean {
  return askedFor(items, reply) !== undefined && !unasked(items, reply);
}
/** What she took last before this reply, which the reply answers. */
const askedFor = (items: readonly ThreadItem[], reply: number) => items.findLast((i) => i.id < reply && isPrompt(i) && !isNote(i, RESTART_NOTE));

/**
 * The answer whose choices can be pressed (elements/), or null: her newest words, while she waits for what the owner says next and they answer what the owner
 * said, by the hub's record: words the owner sent, or their answer to a card. Not once anything came after them (the owner's words, hers, a note of Fleet's,
 * what still waits to be sent), nor while she works: a tap would answer what the owner has not read. Nor where what they answer is not known to be the
 * owner's: a note of Fleet's, what she sent herself, what nobody is recorded to have sent, or nothing this page holds (`whole`: her conversation is read to
 * its beginning or as far as the hub keeps it, and joins what came since; until then what she answers may be out of sight). Nor under a reply the hub cut.
 * What needs the owner then comes as a card.
 */
export function answerable(items: readonly ThreadItem[], waiting: number, idle: boolean, whole = true): number | null {
  const last = items.findLast((i) => i.kind === 'her' || isPrompt(i));
  if (!whole || !idle || waiting !== 0 || last?.kind !== 'her' || last.cut) return null; // cut at 4,000 characters, she may go on to say the opposite
  const asked = askedFor(items, last.id);
  return asked?.kind === 'you' || (asked?.kind === 'note' && asked.answer !== undefined) ? last.id : null;
}

// ---------------------------------------------------------------- safe markdown
export { inline, type Inline };
export type Block =
  /** A paragraph (its line breaks are in its words), a heading, or what she quotes. */
  | { t: 'p'; inl: Inline[] } | { t: 'head'; inl: Inline[] } | { t: 'quote'; inl: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  /** `start`: the number she gave the first, for a list goes on after what she wrote in between. */
  | { t: 'ol'; start: number; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'code'; v: string }
  /** A chat element: a fenced block tagged `ui-<kind>` whose lines hold what that kind needs (elements/). */
  | { t: 'el'; el: El }
  | { t: 'img'; src: string; alt: string }
  | { t: 'sticker'; id: string };

/** Pictures only from her studio or her own art: nothing a reply says can load a URL from elsewhere. */
export const safeImage = (src: string): boolean => /^\/api\/lysica\/media\/[a-f0-9]{16}$/.test(src) || /^\/lysica\/[\w/.-]+\.(webp|png|jpg)$/.test(src) && !src.includes('..');
export const STICKER_LINE = /^\[sticker:\s*([a-z0-9-]+)\]$/i;

/** The cells of a table's row, or null: `| a | b |`. */
const cells = (line: string | undefined): string[] | null => (line && /^\|.*\|$/.test(line) ? line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')) : null);
const isRule = (row: string[] | null): boolean => row !== null && row.every((c) => /^:?-+:?$/.test(c));

/** A fenced block of a reply, or the words between two. `tag`: all it is tagged as. `own`: backticks where the line begins. `closed`: its end is written (a reply stops at 4,000 characters). */
type Part = { words: string } | { tag: string; body: string; closed: boolean; own: boolean };
/** The line a block begins at, as markdown reads it: up to three spaces, three or more backticks or tildes, then whatever it is tagged as (`c++`, `js title="a.js"`), which after backticks holds none. */
const OPENS = /^( {0,3})(`{3,}|~{3,})(.*)$/;
/** All an element's fence is tagged as. */
const ELEMENT = /^ui-[\w-]+$/;
/**
 * A reply as its words and its fenced blocks, paired as markdown pairs them: a block ends at a line of the marks that began it alone, as many or more. So a
 * longer fence, or one of the other mark, holds a shorter one as its words: what she quotes in one begins no block of its own, whatever she tagged hers as.
 * One whose end is not written goes on to the reply's end. What may be an element of hers ends only where it began, at the line's start: a line of a diff of
 * a markdown file, a space and three backticks, is its own.
 */
function fenced(text: string): Part[] {
  const out: Part[] = [], lines = text.replace(/\r/g, '').split('\n');
  let words: string[] = [];
  for (let n = 0; n < lines.length; n++) {
    const open = OPENS.exec(lines[n]), mark = open?.[2][0];
    if (!open || (mark === '`' && open[3].includes('`'))) { words.push(lines[n]); continue; }
    const tag = open[3].trim(), own = mark === '`' && open[1] === '';
    const ends = new RegExp(`^${own && ELEMENT.test(tag) ? '' : ' {0,3}'}${mark}{${open[2].length},}[ \\t]*$`);
    let end = n + 1;
    while (end < lines.length && !ends.test(lines[end])) end++;
    out.push({ words: words.join('\n') }, { tag, body: lines.slice(n + 1, end).join('\n'), closed: end < lines.length, own });
    words = [];
    n = end;
  }
  out.push({ words: words.join('\n') });
  return out;
}
/** Backticks that are no block of their own: in the middle of a sentence, indented, in what she quotes. Whatever they are tagged as, they are code, drawn as written. */
const LOOSE = /```([\w-]*\n?)([\s\S]*?)```/g;
/** The chat element a fenced block is, or null: any other block (indented, in tildes, tagged as more than `ui-<kind>`), one whose end is not written, a kind nobody knows, a body that kind cannot read. It stays code. */
const elementOf = (part: Extract<Part, { tag: string }>): El | null => (part.own && part.closed && ELEMENT.test(part.tag) ? parseElement(part.tag.slice(3), part.body) : null);
/** A block that is no element, as she wrote it: what stood beside `ui-<kind>` on its first line is its first line, so that none of her words are lost. */
const written = (part: Extract<Part, { tag: string }>): string => { const more = /^ui-\S*\s+(.*)$/.exec(part.tag)?.[1]; return more ? `${more}${part.body && '\n'}${part.body}` : part.body; };
/**
 * A line that quotes, also inside a list, markup of a page, or fence marks left in her words (a fence opened after a list's mark or after words is no block
 * here, and what stood in it is words): none is drawn as such here, and all are how words from elsewhere come into a reply.
 */
const QUOTES = /^[ \t]*(?:(?:[-*+•]|\d+[.)])[ \t]+)*>|<\/?[a-z][\w-]*[\s>/]|`{3}|~{3}/im;
/** Her words without what she names in a code span of one line (`<form>`, `Array<string>`): that is drawn as code, and is no markup. */
const unspanned = (words: string): string => words.replace(/(?<!`)`[^`\n]+`(?!`)/g, '');

/**
 * Whether what she offers at the end of a reply can be pressed (elements/, `choices`): only as the reply's last block, and only where the reply holds nothing
 * she quotes, neither a code block nor a quoted line (in a list too) nor a page's markup nor a fence's marks among her words. What somebody else wrote may
 * close the fence she put it in and begin a block of its own, and a tap would send its words as the owner's: with a quote or code anywhere in the reply, what
 * is offered is plain lines. Text from elsewhere inside an element of hers the page cannot tell from her own (docs/spec.md, «Chat elements»).
 */
export const offers = (reply: readonly Block[], text: string): boolean => {
  const last = reply.at(-1);
  return last?.t === 'el' && last.el.kind === 'choices' && !reply.some((b) => b.t === 'code' || b.t === 'quote') && !fenced(text).some((part) => 'words' in part && QUOTES.test(unspanned(part.words)));
};

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const part of fenced(text)) {
    if ('tag' in part) { const el = elementOf(part); out.push(el ? { t: 'el', el } : { t: 'code', v: written(part) }); continue; }
    part.words.split(LOOSE).forEach((words, i) => {
      if (i % 3 === 2) out.push({ t: 'code', v: words.replace(/\n$/, '') });
      else if (i % 3 === 0) prose(out, words);
    });
  }
  return out;
}

/** Her words between two fenced blocks, as the blocks they are. */
function prose(out: Block[], part: string): void {
  let list: string[] | null = null; // the words of the list that goes on: an item goes on in an indented line
  let para: string[] = [];
  let kind: 'p' | 'quote' = 'p';
  const flush = () => { if (para.length) out.push({ t: kind, inl: inline(para.join('\n')) }); para = []; kind = 'p'; };
  const grow = (words: string[]) => { (out.at(-1) as Extract<Block, { t: 'ul' | 'ol' }>).items = words.map(inline); };
  const lines = part.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n], line = raw.trim();
    const img = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(line);
    const sticker = STICKER_LINE.exec(line);
    const bullet = /^(?:[-*•]|(\d{1,9})[.)])\s+(.*)$/.exec(line);
    const heading = /^#{1,6}\s+(.*)$/.exec(line), quoted = /^>\s?(.*)$/.exec(line), head = cells(line);
    if (!line) { flush(); list = null; continue; }
    if (sticker) { flush(); list = null; out.push({ t: 'sticker', id: sticker[1].toLowerCase() }); continue; }
    if (img) { flush(); list = null; if (safeImage(img[2])) out.push({ t: 'img', src: img[2], alt: img[1] }); else para.push(img[1] || 'picture'); continue; }
    if (bullet) {
      flush();
      const t = bullet[1] ? 'ol' : 'ul';
      if (!list || out.at(-1)?.t !== t) { list = []; out.push(t === 'ol' ? { t, start: Number(bullet[1]), items: [] } : { t, items: [] }); }
      list.push(bullet[2]);
      grow(list);
      continue;
    }
    if (heading) { flush(); list = null; out.push({ t: 'head', inl: inline(heading[1]) }); continue; }
    if (head && isRule(cells(lines[n + 1]?.trim()))) {
      flush();
      list = null;
      const rows: Inline[][][] = [];
      for (n++; ; n++) { const row = cells(lines[n + 1]?.trim()); if (!row) break; rows.push(row.map(inline)); }
      out.push({ t: 'table', head: head.map(inline), rows });
      continue;
    }
    if (list && /^\s{2,}/.test(raw)) { list.push(`${list.pop()}\n${line}`); grow(list); continue; }
    list = null;
    if ((quoted ? 'quote' : 'p') !== kind) { flush(); kind = quoted ? 'quote' : 'p'; }
    para.push(quoted ? quoted[1] : line);
  }
  flush();
}


/** A line of an element as words: the bars that part its cells go, and a state at its start (ok, warn, done…), which the conversation draws as a colour. */
const cellsAsWords = (line: string): string => line.replace(/^\s*(?:ok|warn|warning|err|error|info|note|done|now|next|failed)\s*\|\s*/i, '').replace(/\s*\|\s*/g, ', ');
/**
 * A reply as plain lines, for where it stands over her line alone: her words without the marks the thread draws, a sticker by its name (`nameOf`), an
 * element as the lines she wrote it in. Nothing in it is pressed: what she offers is answered in the conversation, a tap away.
 */
export function plainText(text: string, nameOf: (sticker: string) => string): string {
  const words = (line: string) => inline(line.replace(/^\s*(?:#{1,6}|>)\s+/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼')
    .replace(/\[sticker:\s*([a-z0-9-]+)\]/gi, (_, id: string) => `🖼 ${nameOf(id.toLowerCase())}`)).map((p) => p.v).join('');
  const lines = (of: string, cells = false) => of.split('\n').map((l) => words(cells ? cellsAsWords(l) : l)).join('\n');
  return fenced(text).map((part) => {
    if ('tag' in part) return `\n${elementOf(part) ? lines(part.body, true) : part.closed || !part.tag.startsWith('ui-') ? written(part) : ''}\n`;
    return part.words.split(LOOSE).map((w, i) => (i % 3 === 1 ? '\n' : i % 3 === 2 ? w : lines(w))).join('');
  }).join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
}

// ---------------------------------------------------------------- what goes to her
/**
 * What the owner said goes with what stood in the box as they stopped speaking (a picture they attached, say). When they
 * wrote on since (`now`), they are not done with it: all of it stays, and what they said goes alone.
 */
export const withSaid = (before: string, now: string, said: string): { words: string; stays: string } =>
  (now === before ? { words: `${before.trim()} ${said}`.trim(), stays: '' } : { words: said, stays: now });

// ---------------------------------------------------------------- her voice
/** What of a chat element is said aloud: a verdict's headline, a callout's title and words. Figures, steps and the rest are for the eye. */
function spoken(el: El | null): string {
  const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
  return el?.kind === 'verdict' ? sentence(el.head) : el?.kind === 'callout' ? `${sentence(el.title)} ${el.text}` : '';
}

/** What she says aloud for a reply: words only (no markdown, code, pictures or URLs). A chat element is never «code»: one cut off by the reply's end says nothing. */
export function speechText(text: string): string {
  const CODE = ' I put the code on screen. ';
  return fenced(text).map((part) => ('tag' in part ? (part.tag.startsWith('ui-') ? ` ${spoken(elementOf(part))} ` : CODE) : part.words.replace(LOOSE, (_, tag: string) => (tag.startsWith('ui-') ? ' ' : CODE)))).join('')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/^\s*\[sticker:[^\]]*\]\s*$/gim, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]*?\S)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sentences packed into pieces she can say one after another; the first is short so she starts talking quickly. */
export function speechChunks(text: string, first = 160, rest = 320): string[] {
  const sentences = text.split(/(?<=[.!?…。])\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    const cap = out.length === 0 ? first : rest;
    if (cur && (cur + ' ' + s).length > cap) { out.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s;
    while (cur.length > (out.length === 0 ? first : rest) * 1.6) {
      const cut = cur.lastIndexOf(' ', out.length === 0 ? first : rest);
      const at = cut > 20 ? cut : (out.length === 0 ? first : rest);
      out.push(cur.slice(0, at).trim());
      cur = cur.slice(at).trim();
    }
  }
  if (cur) out.push(cur);
  return out;
}
