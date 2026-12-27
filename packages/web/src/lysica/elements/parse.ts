// What a chat element says, read from the body of a fenced block tagged `ui-<kind>` in a reply of Lysica's: plain lines, as
// rows of cells parted by a bar (`\|` is a bar in a cell) or as `key: value`. Every line must be one the kind knows, or the
// whole block is no element and stays the code block it is, so nothing she wrote is ever lost or drawn as something else.
// Only typed data leaves here: no markup, and an address only where a kind has a link, over http(s). Pure.

/** How something stands. In a body also `warning`, `error` and `note` (which is `info`). */
export type State = 'ok' | 'warn' | 'err' | 'info';
export type StepState = 'done' | 'now' | 'next' | 'failed';

export type El =
  | { kind: 'verdict'; state: State; head: string; text: string }
  | { kind: 'stats'; items: { label: string; value: string; state: State | null; note: string }[] }
  | { kind: 'meter'; items: { label: string; value: number; max: number; unit: string }[] }
  | { kind: 'steps'; items: { state: StepState; title: string; detail: string }[] }
  | { kind: 'checklist'; items: { done: boolean; text: string }[] }
  | { kind: 'facts'; items: { key: string; value: string }[] }
  | { kind: 'compare'; options: { name: string; pick: boolean }[]; rows: { name: string; cells: string[] }[] }
  | { kind: 'callout'; state: State; title: string; text: string }
  | { kind: 'choices'; labels: string[] }
  | { kind: 'diff'; lines: { sign: '+' | '-' | ' '; text: string }[] }
  | { kind: 'bars'; items: { label: string; value: number; unit: string }[] }
  | { kind: 'timeline'; items: { when: string; what: string; detail: string }[] }
  | { kind: 'sources'; items: { title: string; href: string | null; sure: string }[] }
  | { kind: 'money'; rows: { what: string; amount: string; note: string }[]; total: string | null }
  | { kind: 'workers'; items: { name: string; says: string; note: string }[] }
  | { kind: 'pros'; items: { pro: boolean; text: string }[] };

type Kind = El['kind'];
type Of<K extends Kind> = Extract<El, { kind: K }>;

/** At most this many reply buttons, each at most this long: more is a menu, and longer is not read before it is tapped. */
export const MAX_CHOICES = 6;
const MAX_CHOICE = 80;

const STATES: Record<string, State> = { ok: 'ok', warn: 'warn', warning: 'warn', err: 'err', error: 'err', info: 'info', note: 'info' };
const STEPS: Record<string, StepState> = { done: 'done', now: 'now', next: 'next', failed: 'failed' };
const stateOf = (cell: string | undefined): State | undefined => STATES[(cell ?? '').toLowerCase()];

/** The lines that say something. */
const lines = (body: string): string[] => body.split('\n').map((l) => l.trim()).filter(Boolean);
/** A line's cells. A bar at its start or its end, as a table's row has them, parts nothing; empty cells at the end are none. */
function cells(line: string): string[] {
  const out = line.replace(/^\|/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  while (out.length > 1 && out.at(-1) === '') out.pop();
  return out;
}
/** A table's rule (`|---|---|`), which a model may put under a first row out of habit: it says nothing. */
const isRule = (row: string[]): boolean => row.every((c) => /^:?-{2,}:?$/.test(c));
/** The rows of a body, each with between `min` and `max` cells and a first one that is not empty, or null. */
function rows(body: string, min: number, max: number): string[][] | null {
  const all = lines(body).map(cells).filter((r) => !isRule(r));
  return all.length && all.every((r) => r.length >= min && r.length <= max && r[0] !== '') ? all : null;
}
/** A figure as she wrote it (`1,250.5`), or null: never a guess at what other words mean. */
function num(cell: string | undefined): number | null {
  const n = cell !== undefined && /^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+(\.\d+)?$/.test(cell) ? Number(cell.replace(/,/g, '')) : null;
  return n !== null && Number.isFinite(n) ? n : null; // four hundred digits are no figure
}
/** An address a link may go to: http(s), whole, and one the browser reads. */
function link(cell: string | undefined): string | null {
  if (!cell || !/^https?:\/\/[^\s<>«»"`]+$/.test(cell)) return null;
  try { return new URL(cell).host ? cell : null; } catch { return null; }
}
/** What nobody sees (a zero-width space, a mark that turns the letters round, a filler or a blank that prints as nothing): never in words a tap sends. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
/** What Claude Code takes as a command where it begins what is sent: `!` runs a shell command with nobody asked (protocol, hers.ts), `/` is a command of its own, `#` writes to its memory. A choice is words to her, never one of those. */
const COMMAND = /^[!/#]/;
/** An `@` that starts a word makes Claude Code attach the file it names (protocol, names.ts): no choice sends one. */
const ATTACHES = /(^|\s)@(?=\S)/;
/** A fence in a label: the block began in words that were no block, and took what came after for its lines. */
const FENCE = /`{3}|~{3}/;

/** A first line `state | headline` (without a state it is `info`), then the words under it. */
function headed(body: string): { state: State; head: string; text: string } | null {
  const [first, ...rest] = lines(body);
  if (!first) return null;
  const row = cells(first), state = row.length > 1 ? stateOf(row[0]) : undefined;
  const head = state ? row.slice(1).join(' | ') : row.join(' | ');
  return head ? { state: state ?? 'info', head, text: rest.join('\n') } : null;
}

const PARSE: { [K in Kind]: (body: string) => Of<K> | null } = {
  verdict: (body) => { const h = headed(body); return h && { kind: 'verdict', ...h }; },
  callout: (body) => { const h = headed(body); return h && { kind: 'callout', state: h.state, title: h.head, text: h.text }; },
  stats: (body) => {
    const all = rows(body, 2, 4);
    if (!all) return null;
    const items = all.map(([label, value, third = '', fourth = '']) => {
      const state = stateOf(third) ?? null;
      // A third cell that is no state is the note; then there is no fourth.
      return state || !third ? { label, value, state, note: fourth } : fourth ? null : { label, value, state, note: third };
    });
    return items.every((i) => i !== null && i.value !== '') ? { kind: 'stats', items: items as Of<'stats'>['items'] } : null;
  },
  meter: (body) => {
    const all = rows(body, 2, 4);
    if (!all) return null;
    // Without a full mark it is a share of a hundred.
    const items = all.map(([label, v, m, unit]) => (m === undefined || (m === '%' && unit === undefined) ? { label, value: num(v), max: 100, unit: '%' } : { label, value: num(v), max: num(m), unit: unit ?? '' }));
    return items.every((i) => i.value !== null && i.max !== null && i.max > 0) ? { kind: 'meter', items: items as Of<'meter'>['items'] } : null;
  },
  bars: (body) => {
    const all = rows(body, 2, 3);
    if (!all) return null;
    const items = all.map(([label, v, unit = '']) => ({ label, value: num(v), unit }));
    return items.every((i) => i.value !== null) ? { kind: 'bars', items: items as Of<'bars'>['items'] } : null;
  },
  steps: (body) => {
    const all = rows(body, 2, 3);
    if (!all) return null;
    const items = all.map(([state, title, detail = '']) => ({ state: STEPS[state.toLowerCase()], title, detail }));
    return items.every((i) => i.state && i.title) ? { kind: 'steps', items } : null;
  },
  checklist: (body) => {
    const items = lines(body).map((l) => /^(?:[-*]\s+)?\[([ xX]?)\]\s+(.+)$/.exec(l));
    return items.length && items.every((m) => m) ? { kind: 'checklist', items: items.map((m) => ({ done: /x/i.test(m![1]), text: m![2] })) } : null;
  },
  facts: (body) => {
    const items = lines(body).map((l) => {
      // `key: value`, where a bar in the value is a bar; else two cells.
      const row = cells(l), said = /^([^:|]+):\s+(.+)$/.exec(l);
      return said ? { key: said[1].trim(), value: said[2].replace(/\\\|/g, '|') } : row.length === 2 && row[0] && row[1] ? { key: row[0], value: row[1] } : null;
    });
    return items.length && items.every((i) => i) ? { kind: 'facts', items: items as Of<'facts'>['items'] } : null;
  },
  compare: (body) => {
    const [head, ...rest] = lines(body).map(cells).filter((r) => !isRule(r));
    if (!head || !rest.length) return null;
    // The corner over the properties may be left empty; a star, bold or «(recommended)» marks the option she would take.
    const names = head[0] === '' ? head.slice(1) : head;
    const options = names.map((n) => {
      const name = n.replace(/^\*+\s*|\s*\*+$/g, '').replace(/\s*\(recommended\)$/i, '').trim();
      return { name, pick: name !== n };
    });
    if (options.length < 2 || options.length > 4 || options.some((o) => !o.name)) return null;
    if (rest.some((r) => !r[0] || r.length < 2 || r.length > options.length + 1)) return null;
    return { kind: 'compare', options, rows: rest.map(([name, ...given]) => ({ name, cells: options.map((_, k) => given[k] ?? '') })) };
  },
  choices: (body) => {
    const labels = lines(body).map((l) => l.replace(/^(?:[-*•]|\d{1,2}[.)])\s+/, '').replace(/\s+/g, ' '));
    const fit = labels.length > 0 && labels.length <= MAX_CHOICES && new Set(labels).size === labels.length;
    return fit && labels.every((l) => l && l.length <= MAX_CHOICE && !UNSEEN.test(l) && !COMMAND.test(l) && !ATTACHES.test(l) && !FENCE.test(l)) ? { kind: 'choices', labels } : null;
  },
  diff: (body) => {
    const all = body.replace(/\n+$/, '').split('\n').map((l) => (/^[+\- ]/.test(l) ? { sign: l[0] as '+' | '-' | ' ', text: l.slice(1) } : { sign: ' ' as const, text: l }));
    return all.some((l) => l.sign !== ' ') ? { kind: 'diff', lines: all } : null;
  },
  timeline: (body) => {
    const all = rows(body, 2, 3);
    return all && all.every((r) => r[1]) ? { kind: 'timeline', items: all.map(([when, what, detail = '']) => ({ when, what, detail })) } : null;
  },
  sources: (body) => {
    const all = rows(body, 1, 3);
    if (!all) return null;
    const items = all.map(([title, second, third]) => {
      // A second cell that is no address says how sure she is; then there is no third. A title may itself be the address.
      return link(second) ? { title, href: link(second), sure: third ?? '' } : third !== undefined ? null : { title, href: link(title), sure: second ?? '' };
    });
    return items.every((i) => i) ? { kind: 'sources', items: items as Of<'sources'>['items'] } : null;
  },
  money: (body) => {
    const all = rows(body, 2, 3);
    // An amount has a figure in it; what it means is hers to say, and the page adds nothing up.
    if (!all || all.some((r) => !/\d/.test(r[1]))) return null;
    const isTotal = (r: string[]) => /^(total|sum|=)$/i.test(r[0]);
    const totals = all.filter(isTotal), list = all.filter((r) => !isTotal(r));
    if (totals.length > 1 || !list.length) return null;
    return { kind: 'money', rows: list.map(([what, amount, note = '']) => ({ what, amount, note })), total: totals[0]?.[1] ?? null };
  },
  workers: (body) => {
    const all = rows(body, 1, 3);
    return all && { kind: 'workers', items: all.map(([name, says = '', note = '']) => ({ name, says, note })) };
  },
  pros: (body) => {
    const items = lines(body).map((l) => /^([+\-−])\s+(.+)$/.exec(l));
    return items.length && items.every((m) => m) ? { kind: 'pros', items: items.map((m) => ({ pro: m![1] === '+', text: m![2] })) } : null;
  },
};

/** Every kind there is: a fence tagged `ui-` with one of these names may be an element. */
export const ELEMENT_KINDS: readonly string[] = Object.keys(PARSE);

/** The element a block of this kind says, or null: a kind nobody knows, or a body that does not hold what the kind needs. */
export function parseElement(kind: string, body: string): El | null {
  return Object.hasOwn(PARSE, kind) ? PARSE[kind as Kind](body.replace(/\r/g, '')) : null;
}

/** How much of the bar is full, never more than all of it. */
export const share = (value: number, max: number): number => (max > 0 ? Math.max(0, Math.min(1, value / max)) : 0);
/** A meter's figures in words: «82%», or «310 of 500 GB (62%)». */
export function meterWords(i: { value: number; max: number; unit: string }): string {
  if (i.max === 100 && i.unit === '%') return `${i.value}%`;
  return `${i.value} of ${i.max}${i.unit ? ` ${i.unit}` : ''} (${Math.round((i.value / i.max) * 100)}%)`;
}
