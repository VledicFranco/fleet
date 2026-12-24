// Lysica's conversation, from her session's events: what the owner said and what Fleet told her (UserPromptSubmit, by the
// hub's record of who sent it), what she did (PreToolUse: orders to workers, studio work) and what she answered (Stop), and a message
// of the owner's that was refused with nothing typed (the hub's audit of it), as the page that sent it may have been gone by then.
// What came of a question of hers only the hub knows: it made a card of it, or did the act under a standing rule of the owner's (H-10).
// Fleet never parses transcripts; the hooks already say all of it. Also the text helpers the thread, the dock and her voice
// need: safe markdown blocks, a reply as plain lines, what goes with words that were said, speech text, speech chunks. Pure.
import type { FleetEvent } from '@fleet/protocol';
import { EVENTS_NOTE, NOTE_FROM_FLEET, promptMadeOf, promptWords, RESTART_NOTE } from '@fleet/protocol/browser';
import { eventText } from '../kit/index.ts';

/** The node keeps a prompt's first 2000 and a reply's first 4000 characters in its hook events (node/session/signals.ts). */
export const PROMPT_CAP = 2000;
export const REPLY_CAP = 4000;

export type ThreadItem =
  | { kind: 'you'; id: number; at: string; text: string }
  | { kind: 'her'; id: number; at: string; text: string; cut?: boolean }
  | { kind: 'act'; id: number; at: string; tool: string; label: string; icon: ActIcon; detail: string }
  | { kind: 'ask'; id: number; at: string; tool: string; detail: string }
  /** What Fleet itself told her, by the hub's record (a release, that a card of hers ended, that outside events wait, a rotation's resume prompt). */
  | { kind: 'note'; id: number; at: string; text: string; cut?: boolean; /** It brought her the owner's answer to a decision card, by the hub's record: the chosen option's label, '' when the note was cut before it. */ answer?: string }
  /** What she sent into her own session with her own credential, by the hub's record. */
  | { kind: 'hers'; id: number; at: string; text: string; cut?: boolean }
  /** What nobody is recorded to have sent through Fleet (keys typed in her terminal, an agent's report, another session's message), word for word. */
  | { kind: 'unsigned'; id: number; at: string; text: string; cut?: boolean }
  | { kind: 'error'; id: number; at: string; text: string };
export type ActIcon = 'fleet' | 'spawn' | 'order' | 'wait' | 'read' | 'stop' | 'swap' | 'paint' | 'look' | 'search' | 'tool';

const ACTS: Record<string, [string, ActIcon]> = {
  fleet_status: ['Looked over the fleet', 'fleet'],
  fleet_list_sessions: ['Checked the sessions', 'fleet'],
  fleet_spawn: ['Started a worker', 'spawn'],
  fleet_send_prompt: ['Gave orders', 'order'],
  fleet_wait: ['Waited on a worker', 'wait'],
  fleet_read_screen: ['Read a screen', 'read'],
  fleet_last_message: ['Read a report', 'read'],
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
  fleet_counts: ['Checked what fails', 'read'], fleet_digest: ['Read where things stand', 'read'], fleet_connections: ['Looked at your accounts', 'read'],
  fleet_rules: ['Looked at your rules', 'read'], fleet_rule_take_back: ['Took back a rule of yours', 'order'],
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
  Glob: ['Looked for files', 'read'], Grep: ['Searched the code', 'read'],
};

/** A tool's name without its MCP prefix (`mcp__fleet__fleet_spawn` → `fleet_spawn`). */
export const bareTool = (tool: string): string => tool.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '');

export function actOf(tool: string): { label: string; icon: ActIcon } {
  const [label, icon] = ACTS[bareTool(tool)] ?? [bareTool(tool).replace(/_/g, ' '), 'tool' as ActIcon];
  return { label, icon };
}

/** Her question: a card, or, where a rule of the owner's covers the act it names, that act and no card. Its words are true of both, until the hub's record says which it was. */
const ASKS = 'fleet_card_ask';
function cameOf(e: FleetEvent): Pick<Extract<ThreadItem, { kind: 'act' }>, 'label' | 'icon' | 'detail'> | null {
  if (e.kind === 'audit.card.create' && e.actor === 'supervisor') return { label: 'Asked you on a card', icon: 'order', detail: str(e.data?.what) };
  if (e.kind === 'rule.used') return { label: eventText(e), icon: 'stop', detail: str(e.data?.name) };
  return null;
}

/** Whether this record can have come of a question given that: an act under a rule only of one that named an act. A hook tells no more of it than the names of what it was given (ADR-010 §4). */
const cameOfIt = (record: FleetEvent, given: string): boolean => record.kind !== 'rule.used' || /\bact\b/.test(given);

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
  if (sentBy === 'human' || (sentBy === undefined && !prompt.includes(NOTE_FROM_FLEET))) return { kind: 'you', id: e.id, at: e.at, text: prompt };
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

/** The conversation, oldest first. Events may come twice (history plus live) and in any order. */
export function threadFrom(events: FleetEvent[]): ThreadItem[] {
  const seen = new Set<number>();
  const out: ThreadItem[] = [];
  /** What came of her questions before the hook that she asked, which her computer holds back while its link is down: that hook is the next that she asked,
   * whatever else of hers it held back before it. No time tells them apart: the record has the hub's clock, and a hook that of her computer. */
  let early: FleetEvent[] = [];
  /** How many of her questions began here and have not ended. */
  let open = 0;
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const d = e.data ?? {}, came = cameOf(e), asks = bareTool(str(d.tool)) === ASKS;
    if (came) {
      // In place of her going to ask: the last one it can have come of, for each has its own and the others wait for theirs, or were refused.
      const at = out.findLastIndex((i) => i.kind === 'act' && i.tool === ASKS && i.label === actOf(ASKS).label && cameOfIt(e, i.detail));
      if (at >= 0) out.splice(at, 1); else early.push(e);
      out.push({ kind: 'act', id: e.id, at: e.at, tool: ASKS, ...came });
      continue;
    }
    // One that ends without having begun here is older than what the page has: its record waits for no other.
    if (asks && (e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure')) { if (open) open--; else early.shift(); continue; }
    if (asks && e.kind === 'hook.PreToolUse') {
      open++;
      const its = early.find((r) => cameOfIt(r, str(d.input)));
      if (its) { early = early.filter((r) => r !== its); continue; }
    }
    if (e.kind === 'hook.UserPromptSubmit') { if (str(d.prompt).trim()) out.push(promptItem(e, str(d.prompt), d.sentBy, d.ownerAnswer)); }
    else if (e.kind === 'hook.Stop' && str(d.lastMessage).trim()) out.push({ kind: 'her', id: e.id, at: e.at, text: str(d.lastMessage), ...(str(d.lastMessage).length >= REPLY_CAP ? { cut: true } : {}) });
    else if (e.kind === 'hook.PreToolUse' && str(d.tool)) out.push({ kind: 'act', id: e.id, at: e.at, tool: bareTool(str(d.tool)), ...actOf(str(d.tool)), detail: str(d.input) });
    else if (e.kind === 'hook.PermissionRequest') out.push({ kind: 'ask', id: e.id, at: e.at, tool: bareTool(str(d.tool)), detail: str(d.input) });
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

/** Whose words the one line to her holds, in the dock and in her panel (data `useDraft`, `sendPrompt`). */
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
 * Whether nobody asked for this reply: what she took last before it is Fleet's note that outside events wait (E-12). After the note that
 * a restart of her computer cut her turn, it is what that turn was on. It stands in her conversation, marked unread, and is not said.
 */
export function unasked(items: readonly ThreadItem[], reply: number): boolean {
  const asked = items.findLast((i) => i.id < reply && isPrompt(i) && !isNote(i, RESTART_NOTE));
  return asked !== undefined && isNote(asked, EVENTS_NOTE);
}

// ---------------------------------------------------------------- safe markdown
export type Inline = { t: 'text' | 'b' | 'i' | 'code'; v: string } | { t: 'link'; v: string; href: string };
export type Block =
  /** A paragraph (its line breaks are in its words), a heading, or what she quotes. */
  | { t: 'p'; inl: Inline[] } | { t: 'head'; inl: Inline[] } | { t: 'quote'; inl: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  /** `start`: the number she gave the first, for a list goes on after what she wrote in between. */
  | { t: 'ol'; start: number; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'code'; v: string }
  | { t: 'img'; src: string; alt: string }
  | { t: 'sticker'; id: string };

/** Pictures only from her studio or her own art: nothing a reply says can load a URL from elsewhere. */
export const safeImage = (src: string): boolean => /^\/api\/lysica\/media\/[a-f0-9]{16}$/.test(src) || /^\/lysica\/[\w/.-]+\.(webp|png|jpg)$/.test(src) && !src.includes('..');
export const STICKER_LINE = /^\[sticker:\s*([a-z0-9-]+)\]$/i;

/** An address she wrote as it is, without the marks of the sentence around it: a full stop, a bracket it did not open. */
function bareLink(found: string): string {
  const url = found.replace(/[.,;:!?'*_…]+$/, '');
  return url.endsWith(')') && url.split(')').length > url.split('(').length ? bareLink(url.slice(0, -1)) : url;
}

/** A mark stands around words: the _ in my_config_file.ts or in an address, and the * in 2*3*4 or *.ts, are none. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|((?<![\p{L}\p{N}*/])\*[^*\s](?:[^*]*[^*\s])?\*(?![\p{L}\p{N}*/])|(?<![\p{L}\p{N}_/])_[^_\s](?:[^_]*[^_\s])?_(?![\p{L}\p{N}_/]))|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>«»"`|]+)/gu;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ t: 'text', v: text.slice(at, m.index) });
    if (m[1]) out.push({ t: 'code', v: m[1].slice(1, -1) });
    else if (m[2]) out.push({ t: 'b', v: m[2].slice(2, -2) });
    else if (m[3]) out.push({ t: 'i', v: m[3].slice(1, -1) });
    else if (m[4]) out.push({ t: 'link', v: m[4], href: m[5] });
    else {
      const url = bareLink(m[6]);
      out.push({ t: 'link', v: url, href: url });
      at = re.lastIndex = m.index + url.length;
      continue;
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: 'text', v: text.slice(at) });
  return out;
}

/** The cells of a table's row, or null: `| a | b |`. */
const cells = (line: string | undefined): string[] | null => (line && /^\|.*\|$/.test(line) ? line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')) : null);
const isRule = (row: string[] | null): boolean => row !== null && row.every((c) => /^:?-+:?$/.test(c));

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const parts = text.replace(/\r/g, '').split(/```[\w-]*\n?([\s\S]*?)```/g);
  parts.forEach((part, i) => {
    if (i % 2 === 1) { out.push({ t: 'code', v: part.replace(/\n$/, '') }); return; }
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
  });
  return out;
}

/** A reply as plain lines, for the dock: her words without the marks the thread draws, a sticker by its name (`nameOf`). */
export function plainText(text: string, nameOf: (sticker: string) => string): string {
  const words = (line: string) => inline(line.replace(/^\s*(?:#{1,6}|>)\s+/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼')
    .replace(/\[sticker:\s*([a-z0-9-]+)\]/gi, (_, id: string) => `🖼 ${nameOf(id.toLowerCase())}`)).map((p) => p.v).join('');
  return text.replace(/\r/g, '').split(/```[\w-]*\n?([\s\S]*?)```/g).map((part, i) => (i % 2 ? part : part.split('\n').map(words).join('\n')))
    .join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
}

// ---------------------------------------------------------------- what goes to her
/**
 * What the owner said goes with what stood in the box as they stopped speaking (a picture they attached, say). When they
 * wrote on since (`now`), they are not done with it: all of it stays, and what they said goes alone.
 */
export const withSaid = (before: string, now: string, said: string): { words: string; stays: string } =>
  (now === before ? { words: `${before.trim()} ${said}`.trim(), stays: '' } : { words: said, stays: now });

// ---------------------------------------------------------------- her voice
/** What she says aloud for a reply: words only (no markdown, code, pictures or URLs). */
export function speechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' I put the code on screen. ')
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
