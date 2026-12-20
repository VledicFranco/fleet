// The roadmap's rules as pure functions (docs/standards/roadmap.md, ADR-017): what an issue's title, labels and body
// must say, which tasks are ready, which can run side by side, and the next free ID. No network here: roadmap.mjs
// reads the issues and hands them in as { number, title, state, labels[], body, parent, blockedBy[{number,state}] }.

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
  next: ['d93f0b', 'Horizon: after now; outcome and acceptance known, details may be open'],
  later: ['fef2c0', 'Horizon: a direction; shaped only when it moves up'],
};
/** The lowest number a new task may take, per letter (ADR-009 decision 3: IDs the removed RFC already used). */
export const ID_FLOOR = { S: 12, R: 10, N: 9, H: 9, V: 8, O: 10, B: 9, A: 12 };
/** Letters that are not tasks: D-n are decisions, P-n scope rules. */
export const RESERVED = ['D', 'P'];
export const WIP_LIMIT = 5;
export const TESTS = ['Talk', 'See', 'Act', 'Decide', 'Own', 'Extend', 'Reuse'];

/** The IDs that lead a title («N-8: …», «V-6, V-7, O-9: …»), or [] when it has none. */
export function titleIds(title) {
  const m = /^([A-Z]-\d+(?:, [A-Z]-\d+)*): \S/.exec(title ?? '');
  return m ? m[1].split(', ') : [];
}

/** The body's `## Heading` sections as { heading: text }, plus the footer line's fields. */
export function sections(body) {
  const out = {};
  let key = null;
  for (const line of (body ?? '').replace(/\r/g, '').split('\n')) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h) { key = h[1]; out[key] = ''; } else if (line.trim() === '---') key = null;
    else if (key) out[key] += `${line}\n`;
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  return out;
}

/** The footer («`N-8` · touches: node/session, web · appetite: M») as { touches: [...], appetite }. */
export function footer(body) {
  const line = (body ?? '').replace(/\r/g, '').split('\n').reverse().find((l) => /touches:|appetite:/.test(l)) ?? '';
  const touches = /touches:\s*([^·]+)/.exec(line)?.[1].split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  return { touches, appetite: /appetite:\s*([SML])\b/.exec(line)?.[1] ?? null };
}

/** A task issue's body from its fields. Parent and blockers are GitHub's own links, never text here. */
export function render(t) {
  const list = (xs) => xs.map((x) => `- ${x}`).join('\n');
  const parts = [`## Outcome\n${t.outcome}${t.moves?.length ? `\n\n**Moves:** ${t.moves.join(', ')}.${t.screen ? ` ${t.screen}` : ''}` : ''}`];
  if (t.ac?.length) parts.push(`## Acceptance\n${t.ac.map((a, i) => `- **AC-${i + 1}** ${a}`).join('\n')}`);
  if (t.check) parts.push(`## Done check\n${t.check}`);
  if (t.bounds?.length) parts.push(`## Boundaries\n${list(t.bounds)}`);
  if (t.pointers?.length) parts.push(`## Pointers\n${list(t.pointers)}`);
  if (t.questions?.length) parts.push(`## Open questions\nEach one stops the build until the owner answers it.\n${list(t.questions)}`);
  if (t.owner) parts.push(`## Needs the owner\n${t.owner}`);
  if (t.done || t.left) parts.push(`## State\n${[t.done && `**Done so far:** ${t.done}`, t.left && `**What is left:** ${t.left}`].filter(Boolean).join('\n\n')}`);
  const foot = [`\`${t.id}\``, t.touches?.length && `touches: ${t.touches.join(', ')}`, t.appetite && `appetite: ${t.appetite}`].filter(Boolean).join(' · ');
  return `${parts.join('\n\n')}\n\n---\n${foot}\n`;
}

const PRIVATE = [[/[\w.+-]+@[\w-]+\.[\w.-]+/, 'an email address'], [/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)[\w.-]+/, 'a home path'], [/\b(?:ghp|gho|github_pat|sk-ant|AIza)[\w-]{8,}/, 'a token']];

/**
 * What is wrong with one roadmap issue, as sentences. Every task: an ID, one horizon, an outcome, a parent epic.
 * A `now` task is ready to build: numbered acceptance, a done check, a size one agent finishes, no open question.
 */
export function lintIssue(i) {
  const errors = [];
  const has = (l) => i.labels.includes(l);
  const text = `${i.title}\n${i.body ?? ''}`;
  for (const [re, what] of PRIVATE) if (re.test(text)) errors.push(`holds ${what}: the repository is public`);
  if (has('idea')) {
    if (has('roadmap')) errors.push('is both an idea and on the roadmap: promote it (drop `idea`) or take it off');
    return errors;
  }
  if (!has('roadmap')) return errors;
  const ids = titleIds(i.title);
  if (!ids.length) errors.push('its title does not start with a task ID («N-8: …»)');
  if (ids.some((id) => RESERVED.includes(id[0])) && !has('needs-owner')) errors.push('a decision (D-n) waits for the owner: label it `needs-owner`');
  const horizons = HORIZONS.filter(has);
  if (horizons.length !== 1) errors.push(`has ${horizons.length} horizon labels; exactly one of ${HORIZONS.join(', ')}`);
  const s = sections(i.body);
  if (!s.Outcome) errors.push('has no «## Outcome»');
  else if (!TESTS.some((t) => s.Outcome.includes(t)) && !/maintenance/i.test(s.Outcome)) errors.push('its outcome names no north-star test it moves («**Moves:** …»), nor says it is maintenance');
  if (has('epic')) {
    if (i.parent) errors.push('an epic has no parent: epics are one level');
    if (!/AC-1\b/.test(s.Acceptance ?? '')) errors.push('an epic states how its outcome is proven («## Acceptance», AC-1…)');
    return errors;
  }
  if (!i.parent && !ids.some((id) => RESERVED.includes(id[0]))) errors.push('has no parent epic (a sub-issue of a B-n)');
  if (has('building') && horizons[0] !== 'now') errors.push('is being built but is not `now`');
  if (horizons[0] !== 'now') return errors;
  const acs = [...(s.Acceptance ?? '').matchAll(/\*\*AC-(\d+)\*\*/g)].map((m) => Number(m[1]));
  if (!acs.length) errors.push('`now` without numbered acceptance criteria (AC-1…)');
  else if (acs.some((n, k) => n !== k + 1)) errors.push('its acceptance criteria are not numbered AC-1, AC-2, … in order');
  if (!s['Done check']) errors.push('`now` without a «## Done check»: the command or test that says pass or fail');
  if (s['Open questions'] && !has('needs-owner')) errors.push('`now` with open questions: answer them, or label it `needs-owner`');
  const { appetite, touches } = footer(i.body);
  if (appetite === 'L') errors.push('`now` with appetite L: split it into tasks one agent finishes');
  if (!appetite) errors.push('`now` without an appetite (S or M) in its footer');
  if (!touches.length) errors.push('`now` without «touches:» in its footer, so nobody can tell what it may run beside');
  return errors;
}

/** Errors across the whole roadmap: duplicate IDs, a blocker that is not on the roadmap, a cycle, too much in progress. */
export function lintAll(issues) {
  const errors = [];
  const road = issues.filter((i) => i.labels.includes('roadmap'));
  const seen = new Map();
  for (const i of road) for (const id of titleIds(i.title)) {
    if (seen.has(id)) errors.push(`#${i.number}: ${id} is also #${seen.get(id)}`);
    else seen.set(id, i.number);
  }
  const open = road.filter((i) => i.state === 'OPEN');
  const numbers = new Set(road.map((i) => i.number));
  for (const i of open) for (const b of i.blockedBy) if (!numbers.has(b.number)) errors.push(`#${i.number}: blocked by #${b.number}, which is not on the roadmap`);
  for (const i of issues) for (const e of lintIssue(i)) if (i.state === 'OPEN') errors.push(`#${i.number} ${titleIds(i.title).join(', ') || i.title}: ${e}`);
  if (waves(open).cycle.length) errors.push(`a dependency cycle among ${waves(open).cycle.map((i) => `#${i.number}`).join(', ')}`);
  const building = open.filter((i) => i.labels.includes('building'));
  if (building.length > WIP_LIMIT) errors.push(`${building.length} tasks are being built; the limit is ${WIP_LIMIT}: finish one before starting another`);
  return errors;
}

const isTask = (i) => i.state === 'OPEN' && i.labels.includes('roadmap') && !i.labels.includes('epic');
const horizonOf = (i) => HORIZONS.find((h) => i.labels.includes(h)) ?? 'later';

/** Open tasks with no open blocker and nobody building them, `now` first. Epics are never built: their tasks are. */
export function ready(issues) {
  return issues.filter((i) => isTask(i) && !i.labels.includes('building') && i.blockedBy.every((b) => b.state !== 'OPEN'))
    .sort((a, b) => HORIZONS.indexOf(horizonOf(a)) - HORIZONS.indexOf(horizonOf(b)) || a.number - b.number);
}

/** Two tasks touch the same component when one's path is the other's or sits inside it («hub» and «hub/cards»). */
export function overlap(a, b) {
  return a.some((x) => b.some((y) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)));
}

/**
 * Lanes: tasks in one lane share a component (directly or through another task) and are built one after another;
 * different lanes can be built side by side. A task that names no component gets a lane with everything: unknown.
 */
export function lanes(tasks) {
  const groups = [];
  for (const t of tasks) {
    const touches = footer(t.body).touches;
    const hit = groups.filter((g) => !touches.length || !g.touches.length || overlap(g.touches, touches));
    const merged = { tasks: [...hit.flatMap((g) => g.tasks), t], touches: touches.length && hit.every((g) => g.touches.length) ? [...new Set([...hit.flatMap((g) => g.touches), ...touches])] : [] };
    for (const g of hit) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return groups.map((g) => g.tasks);
}

/** Open tasks in waves: wave 1 has no open blocker, wave n waits only for earlier waves. What is left is a cycle. */
export function waves(issues) {
  const open = issues.filter(isTask);
  const placed = new Map();
  const out = [];
  let rest = open;
  while (rest.length) {
    const wave = rest.filter((i) => i.blockedBy.every((b) => b.state !== 'OPEN' || placed.has(b.number) || !open.some((o) => o.number === b.number)));
    if (!wave.length) return { waves: out, cycle: rest };
    for (const i of wave) placed.set(i.number, out.length + 1);
    out.push(wave);
    rest = rest.filter((i) => !placed.has(i.number));
  }
  return { waves: out, cycle: [] };
}

/** The next free number for a letter: above every one it ever had, in any issue, open or closed, and its floor. */
export function nextId(issues, letter) {
  if (!/^[A-Z]$/.test(letter) || RESERVED.includes(letter)) throw new Error(`${letter} is not a task letter`);
  const used = issues.flatMap((i) => titleIds(i.title)).filter((id) => id[0] === letter).map((id) => Number(id.slice(2)));
  return `${letter}-${Math.max((ID_FLOOR[letter] ?? 1) - 1, ...used) + 1}`;
}

/** The issue that carries an ID, open or closed. */
export function byId(issues, id) {
  return issues.find((i) => i.labels.includes('roadmap') && titleIds(i.title).includes(id)) ?? null;
}
