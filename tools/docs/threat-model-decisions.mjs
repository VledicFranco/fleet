// The decisions the threat model cites (docs/standards/threat-model.md, task O-1), read for its «Accepted by:» lines: an
// accepted ADR that says who accepted it, and the parts a line names, each one the ADR holds and none it leaves open,
// says only what was so or what it turned down, or leaves to the threat model itself. Pure functions of the texts they
// are given; tools/docs/threat-model-checks.mjs calls them, tools/docs/threat-model.test.mjs proves them on fixtures.

export const AGENT = 'an agent the owner let drive; the owner has not read it';
// The file is one of docs/decisions: no folder in it, so no `..` either.
export const ACCEPTED = /^\s*- Accepted by: \[(ADR-\d{3})([^\]]*)\]\(\.\.\/decisions\/((ADR-\d{3})-[^)/\\]+\.md)\) \((the owner|an agent the owner let drive; the owner has not read it)\)$/;
// The heading of a part an ADR leaves open (ADR-007's «whoever builds A-2 closes or accepts each»), or of a list of tasks
// still to build (ADR-007's «Its tasks», ADR-021's «What the next tasks take from it»): it accepts nothing yet.
const OPEN_PART = /closes or accepts|not accepted|still needs|\btasks\b/i;
// A list item that is one task (`- **A-7** Consolidation while idle…`), wherever it stands.
const TASK_ITEM = /^\s*(?:[-*+]|\d+\.)\s+\*\*([A-Z]-\d+)\*\*/;

/**
 * The task IDs an ADR's Status line says are not accepted with it: ADR-007's «Its open tasks (A-2 to A-11, below) are
 * not accepted with it» gives A-2, A-3, … A-11.
 */
export function notAcceptedTasks(text) {
  const out = new Set();
  const status = /^- \*\*Status:\*\* (.*)$/m.exec(text)?.[1] ?? '';
  for (const sentence of status.split(/(?<=[.;])\s+/).filter((s) => /\bnot accepted\b/i.test(s))) {
    for (const m of sentence.matchAll(/\b([A-Z])-(\d+)(?:\s+to\s+\1-(\d+))?\b/g)) for (let k = Number(m[2]); k <= Number(m[3] ?? m[2]); k++) out.add(`${m[1]}-${k}`);
  }
  return out;
}
// A part that leaves the risk to this document accepts nothing, or the threat model would cite itself: ADR-006's «Fleet
// has no sandbox … (the risk is left open here: the threat model, O-1, …)», ADR-005's «RFC O-1 (threat model) should cover it».
const POINTS_HERE = /\bO-1\b|threat[ -]model/i;
const LEFT_HERE = /\bis open\b|\bshould cover\b|\bcloses or accepts\b|\bleft open\b/i;
const defers = (s) => POINTS_HERE.test(s) && LEFT_HERE.test(s);
// Where an ADR says what was so, or what it turned down: no part there accepts a risk.
const NOT_DECIDED = /^(?:Context|Alternatives)\b|\brejected\b/i;

/** Who accepted an ADR, from its Status line: 'owner', 'agent', or why it is no accepted decision. */
export function adrStatus(text) {
  const s = /^- \*\*Status:\*\* (.*)$/m.exec(text)?.[1];
  if (!s) return { fault: 'has no Status line' };
  if (!/^Accepted\b/.test(s)) return { fault: `is not accepted (${s.slice(0, 40)})` };
  if (/\bby the agent\b/.test(s)) return { who: 'agent' };
  return /\bby the owner\b/.test(s) ? { who: 'owner' } : { fault: 'does not say who accepted it' };
}

/** The innermost heading over `at` (an index into a markdown text), the line holding `at` included; '' when none. */
const headingAt = (text, at) => {
  const end = text.indexOf('\n', at);
  return text.slice(0, end < 0 ? text.length : end).split('\n').filter((l) => /^#{1,6} /.test(l)).at(-1)?.replace(/^#+ /, '') ?? '';
};

/** The list items and paragraphs of a markdown text: where each starts and ends, its text, and the headings over it. */
function units(text) {
  const out = [];
  let at = 0, cur = null, section = '', inner = '';
  for (const l of text.split('\n')) {
    const from = at;
    at += l.length + 1;
    const h = /^(#{1,6}) (.*)$/.exec(l);
    if (h) { inner = h[2]; if (h[1] === '##') section = h[2]; cur = null; continue; }
    if (!l.trim()) { cur = null; continue; }
    if (!cur || /^\s*(?:[-*+]|\d+\.)\s/.test(l)) { cur = { from, to: at, section, inner, text: l }; out.push(cur); } else { cur.to = at; cur.text += `\n${l}`; }
  }
  return out;
}

/**
 * What is wrong with the parts of an ADR an «Accepted by:» line names: each §n, §n-m or «decision n» must be a numbered
 * item of its «## Decision», each Decision or Consequences one of its headings, each «quoted» run in its text once; none
 * may lie under a heading that leaves it open, under Context or an alternative rejected, or in an item that leaves the
 * risk to this document (a heading cited whole holds no such item); and the line must name at least one.
 */
export function partFaults(number, says, text) {
  const faults = [];
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^## Decision/.test(l));
  const end = start < 0 ? -1 : lines.findIndex((l, k) => k > start && /^## /.test(l));
  // Each numbered item of «## Decision» with its own lines: those indented under it, until the next line that is not.
  const decided = new Map();
  let n = null;
  for (const l of start < 0 ? [] : lines.slice(start + 1, end < 0 ? undefined : end)) {
    const d = /^(\d+)\. /.exec(l);
    if (d) { n = Number(d[1]); decided.set(n, l); } else if (n !== null && (!l.trim() || /^\s/.test(l))) decided.set(n, `${decided.get(n)}\n${l}`); else n = null;
  }
  const heads = lines.filter((l) => /^## /.test(l)).map((l) => l.slice(3));
  const all = units(text);
  const brief = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 60);
  const open = notAcceptedTasks(text);
  const openTask = (s) => { const id = TASK_ITEM.exec(s)?.[1]; return id && open.has(id) ? id : null; };
  const plain = says.replace(/«[^»]*»/g, '');
  let named = 0;
  for (const m of plain.matchAll(/(?:§|\bdecision )(\d+)(?:-(\d+))?/g)) {
    for (let k = Number(m[1]); k <= Number(m[2] ?? m[1]); k++) {
      named++;
      if (!decided.has(k)) faults.push(`${number} has no decision ${k}`);
      else if (defers(decided.get(k))) faults.push(`${number} decision ${k} leaves the risk to this document («${brief(decided.get(k))}…»): it accepts nothing`);
    }
  }
  for (const m of plain.matchAll(/\b(Context|Decision|Consequences|Alternatives rejected)\b/g)) {
    named++;
    const h = heads.find((x) => x.startsWith(m[1]));
    if (!h) { faults.push(`${number} has no «## ${m[1]}»`); continue; }
    if (OPEN_PART.test(h)) { faults.push(`${number} leaves «${h}» open: it accepts nothing yet`); continue; }
    if (NOT_DECIDED.test(h)) { faults.push(`${number} «${h}» says what was so or what was turned down: it accepts nothing`); continue; }
    const u = all.find((x) => x.section === h && defers(x.text));
    if (u) faults.push(`${number} «${h}» leaves the risk to this document in «${brief(u.text)}…»: cited whole it accepts nothing, quote the part that does`);
    const t = all.find((x) => x.section === h && openTask(x.text));
    if (t) faults.push(`${number} «${h}» holds ${openTask(t.text)}, which its Status says is not accepted with it: cited whole it accepts nothing, quote the part that does`);
  }
  for (const q of says.matchAll(/«([^»]+)»/g)) {
    named++;
    const at = text.indexOf(q[1]);
    if (at < 0) { faults.push(`${number} has no «${q[1]}», which the line quotes`); continue; }
    const times = text.split(q[1]).length - 1;
    if (times > 1) { faults.push(`${number} holds «${q[1]}» ${times} times: quote words it holds once, so the part is the one meant`); continue; }
    const h = headingAt(text, at);
    const u = all.find((x) => x.from <= at && at < x.to);
    if (OPEN_PART.test(h)) faults.push(`${number} leaves «${q[1]}» open, under «${h}»: it accepts nothing yet`);
    else if (u && openTask(u.text)) faults.push(`${number} «${q[1]}» is in ${openTask(u.text)}, which its Status says is not accepted with it: it accepts nothing yet`);
    else if (u && (NOT_DECIDED.test(u.section) || NOT_DECIDED.test(u.inner))) faults.push(`${number} has «${q[1]}» under «${NOT_DECIDED.test(u.inner) ? u.inner : u.section}», which says what was so or what was turned down: it accepts nothing`);
    else if (u && defers(u.text)) faults.push(`${number} «${q[1]}» leaves the risk to this document («${brief(u.text)}…»): it accepts nothing`);
  }
  if (!named) faults.push(`names no part of ${number}: §n, decision n, a heading such as Consequences, or «quoted words»`);
  return faults;
}

/** What is wrong with one «Accepted by:» line, or null. */
export function acceptedFault(line, files) {
  const m = ACCEPTED.exec(line);
  if (!m) return `«${line.trim()}» is not «- Accepted by: [ADR-NNN …](../decisions/ADR-NNN-….md) (the owner | ${AGENT})»`;
  const [, named, says, file, number, who] = m;
  if (named !== number) return `names ${named} but links ${file}`;
  const rel = `docs/decisions/${file}`;
  if (!files.exists(rel)) return `links ${rel}, which does not exist`;
  const text = files.read(rel);
  const st = adrStatus(text);
  if (st.fault) return `${number} ${st.fault}`;
  const said = who === 'the owner' ? 'owner' : 'agent';
  if (said !== st.who) return `${number} was accepted by ${st.who === 'owner' ? 'the owner' : 'an agent'}, not as written`;
  return partFaults(number, says, text)[0] ?? null;
}
