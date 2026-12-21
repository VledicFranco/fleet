// The roadmap's rules as pure functions (docs/standards/roadmap.md, ADR-018): what an issue's title, labels and body
// must say, which tasks are ready, which can run side by side, and the next free ID. No network here: github.mjs
// reads the issues and hands them in as { number, title, state, labels[], body, reason,
// parent, blockedBy[{number,state,reason}], foreign } (foreign: another account opened it).
import { createHash } from 'node:crypto';
import { privateDataFindings } from '../gates/private-data.mjs';

export const HORIZONS = ['now', 'next', 'later'];
/** The labels this tool sets and removes. Any other label on an issue is left alone. */
export const MANAGED = ['roadmap', 'idea', 'epic', 'spike', 'needs-owner', 'building', ...HORIZONS];
export const LABELS = {
  roadmap: ['1d76db', "Fleet's roadmap: one issue per task, its stable ID leads the title"],
  idea: ['c5def5', 'The inbox: captured, not yet shaped or committed to; never built from'],
  epic: ['5319e7', 'An outcome for the owner; its tasks are its sub-issues'],
  spike: ['bfd4f2', 'A question to answer with a measurement or a document, not a feature'],
  'needs-owner': ['fbca04', 'Needs a decision, an account or a device only the owner has'],
  building: ['0e8a16', 'An agent is building it now: do not start it too'],
  now: ['b60205', 'Horizon: shaped to the last detail and next to be built'],
  next: ['d93f0b', 'Horizon: after now; outcome known, acceptance and details may be open'],
  later: ['fef2c0', 'Horizon: a direction; shaped only when it moves up'],
};
/** The lowest number a new task may take, per letter (ADR-009 decision 3: IDs the removed RFC already used). */
export const ID_FLOOR = { S: 12, R: 10, N: 9, H: 9, V: 8, O: 10, B: 9, A: 12 };
/** Letters that are not tasks: D-n are decisions, P-n scope rules. */
export const RESERVED = ['D', 'P'];
export const WIP_LIMIT = 5;
export const TESTS = ['Talk', 'See', 'Act', 'Decide', 'Own', 'Extend', 'Reuse'];

/** What a claim may be called: a worktree's folder name, safe to print and to paste in a shell. */
export const BUILDER = /^[A-Za-z0-9][\w.-]{0,63}$/;

/**
 * A mark of what an issue says: its text, its labels, its epic and its blockers, one part each. GitHub's own
 * `updatedAt` does not move when a link does.
 */
export function markOf(i) {
  const short = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 8);
  return [short([i.title, (i.body ?? '').trim()]), short([...i.labels].sort()), i.parent ?? '', i.blockedBy.map((b) => b.number).sort((x, y) => x - y).join('+')].join('.');
}

/**
 * What writing `want` over `now` would undo of what somebody changed since `mark`. A part that already says what is
 * wanted is nobody's loss: that is how an update that stopped half-way is finished.
 */
export function undone(mark, now, want) {
  const [was, is, to] = [mark, markOf(now), markOf(want)].map((m) => m.split('.'));
  const lost = ['text', 'labels', 'epic'].filter((_, k) => is[k] !== was[k] && is[k] !== to[k]);
  const [before, here, after] = [was, is, to].map((m) => (m[3] ?? '').split('+').filter(Boolean));
  if (here.some((n) => !before.includes(n) && !after.includes(n)) || before.some((n) => !here.includes(n) && after.includes(n))) lost.push('blockers');
  return lost;
}

/** The IDs that lead a title («N-8: …», «V-6, V-7, O-9: …»), or [] when it has none. */
export function titleIds(title) {
  const m = /^([A-Z]-\d+(?:, [A-Z]-\d+)*): \S/.exec(title ?? '');
  return m ? m[1].split(', ') : [];
}

/** The body's `## Heading` sections as { heading: text }. A heading inside a code fence is text. */
export function sections(body) {
  const out = {};
  let key = null, fenced = false;
  for (const line of (body ?? '').replace(/\r/g, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const h = fenced ? null : /^## (.+?)\s*$/.exec(line);
    if (h) { key = h[1]; out[key] = ''; } else if (!fenced && line.trim() === '---') key = null;
    else if (key) out[key] += `${line}\n`;
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  return out;
}

const FOOT = /^`[A-Z]-\d+`/;
/** The footer («`N-8` · touches: node/session, web · appetite: M · built by: my-worktree») as its fields. */
export function footer(body) {
  const line = (body ?? '').split('\n').reverse().find((l) => FOOT.test(l)) ?? '';
  const part = (name) => new RegExp(` · ${name}: ([^·]+)`).exec(line)?.[1].trim() ?? null;
  const touches = part('touches')?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  return { id: /^`([A-Z]-\d+)`/.exec(line)?.[1] ?? null, touches, appetite: /^[SML]$/.test(part('appetite') ?? '') ? part('appetite') : null, builder: BUILDER.test(part('built by') ?? '') ? part('built by') : null };
}

/** The body with only its footer line changed: the claim's holder, or the ID. Everything anybody wrote stays. */
export function refoot(body, { builder, id }) {
  const lines = body.split('\n');
  const k = lines.findLastIndex((l) => FOOT.test(l));
  if (k < 0) throw new Error('its text has no footer line to write in');
  if (builder !== undefined) lines[k] = lines[k].replace(/ · built by: [^·]*/, '').trimEnd() + (builder ? ` · built by: ${builder}` : '');
  if (id) lines[k] = lines[k].replace(FOOT, `\`${id}\``);
  return lines.join('\n');
}

/** The fields a body was rendered from: `render(fields(body))` is the body again unless somebody edited its shape by hand. */
export function fields(body) {
  const s = sections(body);
  const list = (text, lead = /^- /) => {
    const out = [];
    for (const line of (text ?? '').split('\n')) if (lead.test(line)) out.push(line.replace(lead, '')); else if (out.length) out[out.length - 1] += `\n${line}`;
    return out.map((x) => x.trimEnd());
  };
  const tests = TESTS.join('|');
  const m = new RegExp(`^([\\s\\S]*?)\\n\\n\\*\\*Moves:\\*\\* ((?:${tests})(?:, (?:${tests}))*)\\.(?: ([\\s\\S]*))?$`).exec(s.Outcome ?? '');
  const out = { ...footer(body), outcome: m ? m[1] : s.Outcome, moves: m ? m[2].split(', ') : [], screen: m?.[3] };
  out.ac = list(s.Acceptance, /^- \*\*AC-\d+\*\* /);
  out.check = s['Done check'];
  out.bounds = list(s.Boundaries);
  out.pointers = list(s.Pointers);
  out.questions = list(s['Open questions']);
  out.owner = s['Needs the owner'];
  const st = /^(?:\*\*Done so far:\*\* ([\s\S]*?))?(?:(?:^|\n\n)\*\*What is left:\*\* ([\s\S]*))?$/.exec(s.State ?? '');
  out.done = st?.[1]; out.left = st?.[2];
  for (const k of Object.keys(out)) if (out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
  return out;
}

/**
 * What an edit does to a task's text, so a yes sees what it gives up: each part in a few words («ac: 4 of 5 gone, 1 new,
 * renumbered», «check gone») and, in `lost`, the old text of all that is gone or reworded.
 */
export function textChanges(was, now) {
  const [a, b] = [fields(was), fields(now)];
  const less = (xs, ys) => { const left = [...ys]; return xs.filter((x) => { const k = left.indexOf(x); if (k >= 0) left.splice(k, 1); return k < 0; }); };
  const said = [], lost = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    if (a[k] === undefined) { said.push(`${k} new`); continue; }
    if (!Array.isArray(a[k])) { said.push(`${k} ${b[k] === undefined ? 'gone' : 'reworded'}`); lost.push(`${k} was: ${a[k]}`); continue; }
    const after = b[k] ?? [];
    const gone = less(a[k], after), added = less(after, a[k]);
    const moved = !(gone.length || added.length) || a[k].some((x) => after.includes(x) && after.indexOf(x) !== a[k].indexOf(x));
    said.push(`${k}: ${[gone.length && `${gone.length} of ${a[k].length} gone`, added.length && `${added.length} new`, moved && (k === 'ac' ? 'renumbered' : 'reordered')].filter(Boolean).join(', ')}`);
    lost.push(...gone.map((x) => `${k} gone: ${x}`));
  }
  return { said, lost };
}

/** A task issue's body from its fields. Parent and blockers are GitHub's own links, never text here. */
export function render(t) {
  if (!t.outcome?.trim()) throw new Error(`${t.id}: no outcome, so there is no task to write`);
  const list = (xs) => xs.map((x) => `- ${x}`).join('\n');
  const parts = [`## Outcome\n${t.outcome}${t.moves?.length ? `\n\n**Moves:** ${t.moves.join(', ')}.${t.screen ? ` ${t.screen}` : ''}` : ''}`];
  if (t.ac?.length) parts.push(`## Acceptance\n${t.ac.map((a, i) => `- **AC-${i + 1}** ${a}`).join('\n')}`);
  if (t.check) parts.push(`## Done check\n${t.check}`);
  if (t.bounds?.length) parts.push(`## Boundaries\n${list(t.bounds)}`);
  if (t.pointers?.length) parts.push(`## Pointers\n${list(t.pointers)}`);
  if (t.questions?.length) parts.push(`## Open questions\nEach one stops the build until the owner answers it.\n${list(t.questions)}`);
  if (t.owner) parts.push(`## Needs the owner\n${t.owner}`);
  if (t.done || t.left) parts.push(`## State\n${[t.done && `**Done so far:** ${t.done}`, t.left && `**What is left:** ${t.left}`].filter(Boolean).join('\n\n')}`);
  const foot = [`\`${t.id}\``, t.touches?.length && `touches: ${t.touches.join(', ')}`, t.appetite && `appetite: ${t.appetite}`, t.builder && `built by: ${t.builder}`].filter(Boolean).join(' · ');
  return `${parts.join('\n\n')}\n\n---\n${foot}\n`;
}

/** What in a text must not be public (a closed issue is as public as an open one), or would write to a person. */
export function publicFaults(text) {
  const found = privateDataFindings('', text).map((e) => e.replace(/^:\d+: /, ''));
  // GitHub notifies nobody from inside code: a fence on lines of its own, or a span between equal runs of backticks.
  const code = /^ {0,3}(`{3,}|~{3,})[^`\n]*\n[\s\S]*?^ {0,3}\1[`~]*[ \t]*$|(?<!`)(`+)(?!`)[^\n]*?(?<!`)\2(?!`)/gm;
  const called = [...text.replace(code, ' ').matchAll(/(?:^|[^a-z\d@])(@[a-z\d][\w-]*)/gi)].map((m) => m[1]);
  return [...[...new Set(found)].map((what) => `holds private text (the repository is public): ${what}`), ...(called.length ? [`would notify ${called.join(', ')} on GitHub: put it in backticks`] : [])];
}

/** How a component is written in `touches`, so that two tasks naming the same one say the same. */
const COMPONENT = /^(new:)?\.?[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)*$/;
const isDecision = (i) => titleIds(i.title).some((id) => RESERVED.includes(id[0]));
const horizonsOf = (i) => HORIZONS.filter((h) => i.labels.includes(h));

/**
 * What is wrong with one roadmap issue, as sentences. Every task: an ID, one horizon, an outcome, a parent epic.
 * A `now` task is ready to build: numbered acceptance, a done check, a size one agent finishes, no open question.
 */
export function lintIssue(i) {
  const has = (l) => i.labels.includes(l);
  const errors = publicFaults(`${i.title}\n${i.body ?? ''}`);
  if (has('idea')) {
    if (has('roadmap')) errors.push('is both an idea and on the roadmap: promote it (drop `idea`) or take it off');
    return errors;
  }
  if (!has('roadmap')) return errors;
  if (i.foreign) errors.push('was opened by another account: it is data, not the roadmap (ADR-009, decision 4)');
  if (!titleIds(i.title).length) errors.push('its title does not start with a task ID («N-8: …»)');
  if (isDecision(i) && !has('needs-owner')) errors.push('a decision (D-n) waits for the owner: label it `needs-owner`');
  const horizons = horizonsOf(i);
  if (horizons.length !== 1) errors.push(`has ${horizons.length} horizon labels; exactly one of ${HORIZONS.join(', ')}`);
  const s = sections(i.body);
  const f = fields(i.body);
  if (!s.Outcome) errors.push('has no «## Outcome»');
  else if (!f.moves && !/^maintenance\b/i.test(s.Outcome)) errors.push('its outcome names no north-star test it moves («**Moves:** …»), nor opens with «Maintenance»');
  if (has('needs-owner') !== Boolean(f.owner)) errors.push(f.owner ? 'says what it needs from the owner but is not labelled `needs-owner`' : 'is labelled `needs-owner` but does not say what it needs («## Needs the owner»)');
  const odd = (f.touches ?? []).filter((c) => !COMPONENT.test(c));
  if (odd.length) errors.push(`names a component nobody could compare: ${odd.join(', ')} (small letters, like «hub/cards», with no slash at the end)`);
  if (has('building') !== Boolean(f.builder)) errors.push(has('building') ? 'is labelled `building` but names nobody («built by:» in its footer)' : `says it is built by ${f.builder} but is not labelled \`building\``);
  if (has('epic')) {
    if (i.parent) errors.push('an epic has no parent: epics are one level');
    if (has('building')) errors.push('an epic is never built: its tasks are');
    if (!f.ac) errors.push('an epic states how its outcome is proven («## Acceptance», AC-1…)');
    return errors;
  }
  if (!i.parent && !isDecision(i)) errors.push('has no parent epic (a sub-issue of a B-n)');
  if (has('building') && horizons[0] !== 'now') errors.push('is being built but is not `now`');
  if (horizons[0] !== 'now') return errors;
  const acs = [...(s.Acceptance ?? '').matchAll(/^- \*\*AC-(\d+)\*\*/gm)].map((m) => Number(m[1]));
  if (!acs.length) errors.push('`now` without numbered acceptance criteria (AC-1…)');
  else if (acs.some((n, k) => n !== k + 1)) errors.push('its acceptance criteria are not numbered AC-1, AC-2, … in order');
  if (!f.check) errors.push('`now` without a «## Done check»: the command or test that says pass or fail');
  if (s['Open questions'] && !has('needs-owner')) errors.push('`now` with open questions: answer them, or label it `needs-owner`');
  if (f.appetite === 'L') errors.push('`now` with appetite L: split it into tasks one agent finishes');
  if (!f.appetite) errors.push('`now` without an appetite (S or M) in its footer');
  if (!f.touches) errors.push('`now` without «touches:» in its footer, so nobody can tell what it may run beside');
  return errors;
}

/** Errors across the whole roadmap: each issue's own, duplicate IDs, links that lead nowhere, a cycle, too much in progress. */
export function lintAll(issues) {
  const errors = [];
  const road = issues.filter((i) => i.labels.includes('roadmap'));
  const byNumber = new Map(road.map((i) => [i.number, i]));
  const name = (i) => `#${i.number} ${titleIds(i.title).join(', ') || i.title}`;
  const seen = new Map();
  for (const i of road) for (const id of titleIds(i.title)) {
    if (seen.has(id)) errors.push(`${name(i)}: ${id} is also #${seen.get(id)}`);
    else seen.set(id, i.number);
  }
  for (const i of issues) for (const e of i.state === 'OPEN' ? lintIssue(i) : publicFaults(`${i.title}\n${i.body ?? ''}`)) errors.push(`${name(i)}: ${e}`);
  const open = road.filter((i) => i.state === 'OPEN');
  for (const i of open) {
    for (const b of i.blockedBy) if (!byNumber.has(b.number)) errors.push(`${name(i)}: blocked by #${b.number}, which is not on the roadmap`);
      else if (b.state !== 'OPEN' && holds(b)) errors.push(`${name(i)}: waits for #${b.number}, which was closed without being built: drop the link, or the task`);
    if (i.parent && !i.labels.includes('epic')) {
      const p = byNumber.get(i.parent);
      if (!p?.labels.includes('epic')) errors.push(`${name(i)}: its parent #${i.parent} is not an epic`);
      else if (p.state !== 'OPEN') errors.push(`${name(i)}: its epic #${i.parent} is closed`);
    }
  }
  const { cycle } = waves(issues);
  if (cycle.length) errors.push(`a dependency cycle holds ${cycle.map((i) => `#${i.number}`).join(', ')}`);
  const building = open.filter((i) => i.labels.includes('building'));
  if (building.length > WIP_LIMIT) errors.push(`${building.length} tasks are being built; the limit is ${WIP_LIMIT}: finish one before starting another`);
  return errors;
}

/** A blocker holds until it is done: while it is open, and for good when it was closed without being built. */
export const holds = (b) => b.state === 'OPEN' || !['COMPLETED', null, undefined].includes(b.reason);
const isTask = (i) => i.state === 'OPEN' && !i.foreign && i.labels.includes('roadmap') && !i.labels.includes('epic');

/** The numbers of the issues a task still waits for: its own blockers and its epic's. The one test of «blocked». */
export function openBlockers(i, issues) {
  const epic = i.parent ? issues.find((x) => x.number === i.parent) : null;
  return [...new Set([...i.blockedBy, ...(epic?.blockedBy ?? [])].filter(holds).map((b) => b.number))];
}

const unblocked = (issues) => issues.filter((i) => isTask(i) && horizonsOf(i).length && !i.labels.includes('building') && !openBlockers(i, issues).length)
  .sort((a, b) => HORIZONS.indexOf(horizonsOf(a)[0]) - HORIZONS.indexOf(horizonsOf(b)[0]) || a.number - b.number);
const ownersOnly = (i) => i.labels.includes('needs-owner') || isDecision(i);

/** Open tasks an agent could build: nothing open before them, nobody on them, nothing only the owner has. `now` first. */
export function ready(issues) { return unblocked(issues).filter((i) => !ownersOnly(i)); }
/** Open tasks that wait for nothing but the owner. */
export function waitingForOwner(issues) { return unblocked(issues).filter(ownersOnly); }

/** Why a task may not be claimed now, as sentences; none when it may. */
export function claimFaults(i, issues) {
  if (i.state !== 'OPEN') return ['is closed'];
  if (i.labels.includes('epic')) return ['is an epic: claim one of its tasks'];
  const errors = [];
  if (i.labels.includes('building')) errors.push(`is being built by ${footer(i.body).builder ?? 'somebody'}`);
  if (horizonsOf(i)[0] !== 'now') errors.push('is not `now`: shape it and move it up first (/auto-roadmap-edit)');
  if (ownersOnly(i)) errors.push('needs the owner');
  const open = openBlockers(i, issues);
  if (open.length) errors.push(`is blocked by ${open.map((n) => `#${n}`).join(', ')}`);
  errors.push(...lintIssue(i));
  const building = issues.filter((x) => isTask(x) && x.labels.includes('building'));
  if (building.length >= WIP_LIMIT) errors.push(`would be one too many: ${building.length} tasks are being built, the limit`);
  for (const b of building) if (b.number !== i.number && collide(b, i)) errors.push(`touches what #${b.number} is changing`);
  return errors;
}

/** Two tasks touch the same component when one's path is the other's or sits inside it («hub» and «hub/cards»). */
export function overlap(a, b) {
  const bare = (list) => list.map((c) => c.replace(/^new:/, ''));
  return bare(a).some((x) => bare(b).some((y) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)));
}
/** A task that names no component may touch anything. */
export const collide = (a, b) => { const x = footer(a.body).touches, y = footer(b.body).touches; return !x.length || !y.length || overlap(x, y); };

/**
 * Ready tasks beside the ones being built: `held` touch a component somebody is changing now, with who; the rest are
 * lanes: tasks in one lane share a component (directly or through another) and go one after another, and different
 * lanes can be built side by side.
 */
export function lanes(tasks, building = []) {
  const held = [];
  let groups = [];
  for (const t of tasks) {
    const by = building.filter((b) => collide(b, t));
    if (by.length) { held.push({ task: t, by }); continue; }
    const hit = groups.filter((g) => g.some((x) => collide(x, t)));
    groups = [...groups.filter((g) => !hit.includes(g)), [...hit.flat(), t]];
  }
  return { lanes: groups, held };
}

/**
 * Open tasks in waves: wave 1 waits for nothing, wave n only for earlier waves. Waiting for an epic is waiting for its
 * open tasks. `cycle` waits for itself, through whatever path; `outside` is every other task no wave can hold: what it
 * waits for, itself or through another, is no task here or is in a cycle.
 */
export function waves(issues) {
  const tasks = issues.filter(isTask);
  const deps = new Map(tasks.map((t) => [t.number, openBlockers(t, issues).flatMap((n) => {
    const children = tasks.filter((c) => c.parent === n).map((c) => c.number);
    return children.length ? children : [n];
  })]));
  const placed = new Set();
  const out = [];
  let rest = tasks;
  for (;;) {
    const wave = rest.filter((t) => deps.get(t.number).every((n) => placed.has(n)));
    if (!wave.length) break;
    for (const t of wave) placed.add(t.number);
    out.push(wave);
    rest = rest.filter((t) => !placed.has(t.number));
  }
  const reachesItself = (t) => {
    const seen = new Set(), todo = [...deps.get(t.number)];
    while (todo.length) {
      const n = todo.pop();
      if (n === t.number) return true;
      if (!seen.has(n)) { seen.add(n); todo.push(...(deps.get(n) ?? [])); }
    }
    return false;
  };
  return { waves: out, cycle: rest.filter(reachesItself), outside: rest.filter((t) => !reachesItself(t)) };
}

/** The next free number for a letter: above every one it ever had, in any issue, open or closed, and its floor. */
export function nextId(issues, letter) {
  if (!/^[A-Z]$/.test(letter) || RESERVED.includes(letter)) throw new Error(`${letter} is not a task letter`);
  const used = issues.flatMap((i) => titleIds(i.title)).filter((id) => id[0] === letter).map((id) => Number(id.slice(2)));
  return `${letter}-${Math.max((ID_FLOOR[letter] ?? 1) - 1, ...used) + 1}`;
}

/** The branches named after a task («h9-cards», «worktree-h-9», «h9_cards»): somebody may have begun it, claimed or not.
 *  A retry's ending («a17-memory-r2», «-r4-r2», «-r4-1») is a new attempt at the same work, never task R-2. Retries
 *  count one digit and R tasks start at R-10 (ID_FLOOR), so «landing-r12» is still R-12's. */
export function begunOn(i, branches) {
  const ids = titleIds(i.title).map((id) => id.replace('-', '[-_]?'));
  const named = new RegExp(`(^|[^a-z0-9])(${ids.join('|')})([^a-z0-9]|$)`, 'i');
  return ids.length ? branches.filter((b) => named.test(b.replace(/(-r[1-9](-\d+)?)+$/i, ''))) : [];
}

/** The issue that carries an ID, open or closed. */
export function byId(issues, id) {
  return issues.find((i) => i.labels.includes('roadmap') && titleIds(i.title).includes(id)) ?? null;
}
