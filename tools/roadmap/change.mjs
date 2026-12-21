// Every change to the roadmap (docs/standards/roadmap.md §4: each one needs the owner's yes). What holds here:
//   - a list is checked whole before its first write, and running the same file again finishes one that stopped;
//   - an update changes only what it names, and only an issue nobody touched since it was read;
//   - a claim touches one line of the text, and of two agents who claim at once, one wins.
import { BUILDER, HORIZONS, ID_FLOOR, LABELS, MANAGED, RESERVED, WIP_LIMIT, begunOn, byId, claimFaults, collide, fields, footer, lintAll, markOf, nextId, openBlockers, publicFaults, refoot, render, textChanges, titleIds, undone } from './model.mjs';

const ID = /^[A-Z]-\d+$/;
/** The kinds a task may carry; `roadmap` and the horizon have their own place, `building` comes from a claim. */
const KINDS = ['epic', 'spike', 'needs-owner'];
const TEXT = ['outcome', 'screen', 'check', 'owner', 'done', 'left', 'appetite'];
const LISTS = ['moves', 'ac', 'bounds', 'pointers', 'questions', 'touches'];
const KEYS = ['number', 'from', 'asRead', 'id', 'ids', 'title', 'horizon', 'labels', 'parent', 'blockedBy', ...TEXT, ...LISTS];
/** Long enough that an agent who read the issue before our claim has written its own by now. */
const RACE_MS = 5000;

const nameOf = (i) => titleIds(i.title).join(', ') || i.title;
const labelOf = (i) => `#${i.number} ${nameOf(i)}`;
const managed = (labels) => labels.filter((l) => MANAGED.includes(l));
const same = (a, b) => [...a].sort().join('\n') === [...b].sort().join('\n');

/** The number in `256` or `#256` (a shell reads an unquoted # as a comment), else null. */
const numberIn = (ref) => Number(/^#?(\d+)$/.exec(String(ref ?? ''))?.[1]) || null;

/** An issue by task ID (`H-9`) or number. */
export function find(issues, ref) {
  const n = numberIn(ref);
  const i = n ? issues.find((x) => x.number === n) : ID.test(ref ?? '') ? byId(issues, ref) : null;
  if (!i) throw new Error(`${ref ?? 'nothing'} is no issue of the roadmap (a task ID such as H-9, or its number)`);
  return i;
}

/** One task as the fields `apply` takes, so an update starts from what the issue says now. */
export function exported(i, issues) {
  const ref = (n) => { const x = issues.find((y) => y.number === n); return (x && titleIds(x.title)[0]) ?? `#${n}`; };
  const ids = titleIds(i.title);
  const { id: _id, builder: _builder, ...said } = fields(i.body);
  return {
    number: i.number, asRead: markOf(i), id: ids[0], ...(ids.length > 1 && { ids: ids.join(', ') }), title: ids.length ? i.title.slice(ids.join(', ').length + 2) : i.title,
    horizon: HORIZONS.find((h) => i.labels.includes(h)) ?? null, labels: i.labels.filter((l) => KINDS.includes(l)),
    parent: i.parent ? ref(i.parent) : null, blockedBy: i.blockedBy.map((b) => ref(b.number)), ...said,
  };
}

/** An idea's own words, kept in a comment when it becomes a task. */
const saidAs = (i) => `Shaped from this idea:\n\n> ${`${i.title}\n\n${i.body}`.trim().split('\n').join('\n> ')}`;

/** A task's values with the space around them gone, so what is written is what would be read back. */
function tidy(t) {
  const out = { ...t };
  for (const k of [...TEXT, 'title']) if (typeof out[k] === 'string') out[k] = out[k].trim();
  for (const k of LISTS) if (Array.isArray(out[k])) out[k] = out[k].map((x) => String(x).trim()).filter(Boolean);
  return out;
}

const whole = (i) => HORIZONS.some((h) => i.labels.includes(h));

/** What the issue would be with a task applied: { title, body, labels }, or an error that says why not. */
function shaped(t, have, issues) {
  const unknown = Object.keys(t).filter((k) => !KEYS.includes(k));
  if (unknown.length) throw new Error(`unknown field ${unknown.join(', ')} (${KEYS.join(', ')})`);
  for (const k of [...LISTS, 'labels', 'blockedBy']) if (t[k] !== undefined && !Array.isArray(t[k])) throw new Error(`${k} must be a list`);
  const old = t.number === undefined ? {} : exported(have, issues);
  const task = tidy({ ...old, ...t });
  const title = `${task.ids ?? old.id ?? task.id}: ${task.title ?? ''}`;
  const id = titleIds(title)[0];
  if (!id) throw new Error('needs an ID (from next-id) and a title');
  if (/\n/.test(title) || titleIds(task.title).length) throw new Error('its title is one line, without the ID');
  if (task.horizon != null && !HORIZONS.includes(task.horizon)) throw new Error(`horizon is one of ${HORIZONS.join(', ')}`);
  const odd = (task.labels ?? []).filter((l) => !KINDS.includes(l));
  if (odd.length) throw new Error(`labels are ${KINDS.join(', ')}, not ${odd.join(', ')} (the horizon is its own field)`);
  const double = (task.ac ?? []).filter((a) => !old.ac?.includes(a) && (a.match(/\bshall\b/g) ?? []).length !== 1);
  if (double.length) throw new Error(`a criterion says one thing, with one «shall»: ${double.map((a) => `«${a}»`).join(', ')}`);
  if (task.screen && !task.moves?.length) throw new Error('`screen` is said beside the tests it `moves`: name them, or say it in the outcome');
  const body = render({ ...task, id, builder: have ? footer(have.body).builder : null });
  if (render(fields(body)) !== body) throw new Error('has text that would be read back as something else (a line «## …» or «---», a «·» in touches, or a list item on several lines that starts with «- »)');
  const faults = publicFaults(`${title}\n${body}`);
  if (faults.length) throw new Error(faults.join('; '));
  return { title, body, labels: ['roadmap', ...(task.horizon ? [task.horizon] : []), ...(task.labels ?? []), ...(have?.labels.includes('building') ? ['building'] : [])] };
}

export function changer(hub, { say = console.log } = {}) {
  /** Refuse an issue that no longer says what we read a moment ago. */
  function stillAsRead(i) {
    const now = hub.issue(i.number);
    if (markOf(now) !== markOf(i) || now.state !== i.state) throw new Error(`${labelOf(i)} was edited since it was read: look at it again and retry`);
  }
  function patch(i, change) {
    const labels = change.labels && [...i.labels.filter((l) => !MANAGED.includes(l)), ...change.labels];
    hub.write('PATCH', `issues/${i.number}`, { ...change, ...(labels && { labels }) });
  }

  /** Make the parent and the blockers GitHub's own links; both are found already. `undefined` leaves one as it is. */
  function setLinks(i, parent, blockers) {
    if (parent && parent.number !== i.parent) hub.write('POST', `issues/${parent.number}/sub_issues`, { sub_issue_id: i.id, replace_parent: true });
    if (parent === null && i.parent) hub.write('DELETE', `issues/${i.parent}/sub_issue`, { sub_issue_id: i.id });
    if (parent !== undefined) i.parent = parent?.number ?? null;
    if (blockers === undefined) return;
    for (const w of blockers) if (!i.blockedBy.some((b) => b.number === w.number)) hub.write('POST', `issues/${i.number}/dependencies/blocked_by`, { issue_id: w.id });
    for (const b of i.blockedBy) if (!blockers.some((w) => w.number === b.number)) hub.write('DELETE', `issues/${i.number}/dependencies/blocked_by/${b.id}`);
    i.blockedBy = blockers.map((w) => ({ number: w.number, state: w.state, reason: w.reason, id: w.id }));
  }

  /**
   * Create or update tasks. `number` (with the `asRead` mark `export` gave it) updates that issue; `from` turns that idea
   * into the task and keeps the idea's words in a comment; neither creates one, whose ID must be free.
   */
  function apply(tasks, { dry = false } = {}) {
    if (!Array.isArray(tasks)) throw new Error('the file holds a list of tasks: [{ … }]');
    const issues = hub.issues();
    const before = new Set(lintAll(issues));
    const after = issues.map((i) => ({ ...i }));
    const errors = [];
    const plan = [];
    tasks.forEach((t, k) => {
      const fail = (why) => { errors.push(`${t.id ?? `task ${k + 1}`}: ${why}`); };
      const at = t.number ?? t.from;
      let have = at === undefined ? null : after.find((i) => i.number === at);
      if (at !== undefined && !have) return fail(`#${at} is not on the roadmap or in the ideas inbox`);
      if (have && have.state !== 'OPEN') return fail(`#${at} is closed: a finished task is not rewritten`);
      if (have && plan.some((p) => p.issue === have)) return fail(`#${at} is in the file twice`);
      if (t.number !== undefined && t.id && !titleIds(have.title).includes(t.id)) return fail(`#${at} is ${nameOf(have)}, not ${t.id}`);
      let want;
      try { want = shaped(t, have, after); } catch (e) { return fail(e.message.replace(`${t.id}: `, '')); }
      if (t.number !== undefined && !same(titleIds(want.title), titleIds(have.title))) return fail(`#${at} is ${nameOf(have)}, and an ID never changes`);
      if (t.from !== undefined && have.labels.includes('idea')) {
        const faults = publicFaults(saidAs(have));
        if (faults.length) return fail(`the idea #${at} ${faults.join('; ')}: take it out on GitHub first`);
      } else if (t.from !== undefined && (have.title !== want.title || (!whole(have) && have.body.trim() !== want.body.trim()))) return fail(`#${at} is not an idea: to change a task give its \`number\`; if an earlier run of this file made it one, take it out of the file`);
      for (const id of titleIds(want.title)) {
        const taken = byId(after, id);
        if (!taken && (RESERVED.includes(id[0]) || Number(id.slice(2)) < (ID_FLOOR[id[0]] ?? 1))) return fail(`${id} is not a free task ID: next-id gives one`);
        if (!taken || taken === have) continue;
        // The same task, written by an earlier run of this file: whole (its horizon is written last), or half-way.
        if (!have && taken.number > 0 && taken.state === 'OPEN' && taken.title === want.title && (whole(taken) || taken.body.trim() === want.body.trim())) have = taken;
        else return fail(`${id} is already ${taken.number > 0 ? `#${taken.number}: to change it, export it and apply that; if an earlier run of this file wrote it, take it out of the file` : 'in this file'}; a new task takes the next free ID`);
      }
      if (t.number !== undefined && have.body.trim() !== want.body.trim() && render({ outcome: '-', ...fields(have.body) }).trim() !== have.body.trim()) return fail(`#${at} was edited by hand into a shape this tool would lose; put it back in shape on GitHub first`);
      // Finished by that run: whatever changed since is somebody's.
      if (have && t.number === undefined && !have.labels.includes('idea') && whole(have)) { plan.push({ t, issue: have, was: { ...have }, fail, kept: have.body.trim() === want.body.trim() ? 'already written' : 'already written, and its text is not the file\'s: to change it, export it' }); return; }
      const issue = have ?? { number: -(k + 1), state: 'OPEN', parent: null, blockedBy: [], labels: [] };
      const was = { ...issue };
      Object.assign(issue, want, { labels: [...issue.labels.filter((l) => !MANAGED.includes(l)), ...want.labels] });
      if (!have) after.push(issue);
      plan.push({ t, issue, was, fail });
    });
    for (const p of plan.filter((x) => !x.kept)) {
      try {
        if (p.t.parent !== undefined) p.parent = p.t.parent ? find(after, p.t.parent) : null;
        if (p.t.blockedBy) p.blockers = [...new Set(p.t.blockedBy.map((r) => find(after, r)))];
        if (p.blockers?.includes(p.issue)) throw new Error('cannot wait for itself');
      } catch (e) { p.fail(e.message); continue; }
      if (p.parent !== undefined) p.issue.parent = p.parent?.number ?? null;
      if (p.blockers) p.issue.blockedBy = p.blockers.map((w) => ({ number: w.number, state: w.state, reason: w.reason }));
      const { was, issue } = p;
      p.links = was.parent !== issue.parent || !same(was.blockedBy.map((b) => b.number), issue.blockedBy.map((b) => b.number));
      p.changed = [was.title !== issue.title && 'title', (was.body ?? '').trim() !== issue.body.trim() && 'body', !same(managed(was.labels), managed(issue.labels)) && 'labels'].filter(Boolean);
      if (p.t.number === undefined || !(p.links || p.changed.length)) continue;
      if (!/^\w{8}\.\w{8}\.\d*\.[\d+]*$/.test(p.t.asRead ?? '')) { p.fail(`#${was.number} needs the \`asRead\` that export gives, so nobody's edit is undone`); continue; }
      const lost = undone(p.t.asRead, was, issue);
      if (lost.length) p.fail(`the ${lost.join(' and the ')} of #${was.number} changed since the file was made: export it again, so nobody's edit is undone`);
    }
    if (!errors.length) errors.push(...lintAll(after).filter((e) => !before.has(e)).map((e) => e.replace(/#-\d+/g, 'new')));
    if (errors.length) throw new Error(`nothing was written:\n  ${errors.join('\n  ')}`);

    // What a task needs comes first, so each one is whole, links and all, before the next is begun.
    const order = [];
    const visit = (p) => {
      if (!p || p.seen) return;
      p.seen = true;
      for (const x of [p.parent, ...(p.blockers ?? [])]) visit(plan.find((q) => q.issue === x && q.was.number < 0));
      order.push(p);
    };
    plan.forEach(visit);
    const lost = (p) => (p.blockers ? p.was.blockedBy.filter((b) => !p.blockers.some((w) => w.number === b.number)).map((b) => { const x = issues.find((i) => i.number === b.number); return x ? nameOf(x) : `#${b.number}`; }) : []);
    const line = (p) => {
      if (p.kept) return `${dry ? 'would leave' : 'left'} #${p.was.number} as it is  ${p.issue.title}  (${p.kept})`;
      const gone = managed(p.was.labels).filter((l) => !p.issue.labels.includes(l));
      const links = [p.parent && `in ${titleIds(p.parent.title)[0]}`, p.parent === null && p.was.parent && 'out of its epic', p.blockers?.length && `after ${p.blockers.map(nameOf).join(', ')}`, lost(p).length && `no longer after ${lost(p).join(', ')}`].filter(Boolean).join(', ');
      const text = textChanges(p.was.body ?? '', p.issue.body);
      if (p.was.title !== p.issue.title) text.lost.unshift(`title was: ${p.was.title}`);
      const what = p.was.number < 0 ? 'create' : `update #${p.was.number} (${[...p.changed.flatMap((c) => (c === 'body' ? text.said : c)), p.links && 'links'].filter(Boolean).join('; ') || 'nothing to change'})`;
      return `${dry ? 'would ' : ''}${what}  ${p.issue.title}  [${managed(p.issue.labels).join(', ')}]${gone.length ? `  drops ${gone.join(', ')}` : ''}${links ? `  ${links}` : ''}${dry && p.was.number > 0 ? text.lost.map((x) => `\n      ${x.replaceAll('\n', '\n      ')}`).join('') : ''}`;
    };
    if (dry) { order.forEach((p) => say(line(p))); return; }
    const done = [];
    for (const p of order) {
      try { write(p); } catch (e) {
        throw new Error(`stopped at ${nameOf(p.issue)}: ${e.message}\n  written: ${done.join(', ') || 'nothing'}\n  not finished: ${order.slice(done.length).map((q) => nameOf(q.issue)).join(', ')}\n  Run the same file again: what is written is recognised, and an update whose issue changed asks to be exported again`);
      }
      done.push(nameOf(p.issue));
      say(line(p));
    }
    const twins = lintAll(hub.issues()).filter((e) => /is also #/.test(e) && !before.has(e));
    if (twins.length) throw new Error(`written, but another agent took the same ID meanwhile:\n  ${twins.join('\n  ')}\n  the lowest number keeps it; give the other the next free one: renumber <the higher number>`);

    function write(p) {
      const { issue, parent, blockers } = p;
      if (issue.number < 0) {
        // No horizon until its links are made: `ready` never offers a task whose blockers are not there yet.
        const made = hub.write('POST', 'issues', { title: issue.title, body: issue.body, labels: issue.labels.filter((l) => !HORIZONS.includes(l)) });
        Object.assign(issue, { number: made.number, id: made.id, parent: null, blockedBy: [] });
        setLinks(issue, parent, blockers);
        hub.write('PATCH', `issues/${issue.number}`, { labels: issue.labels });
        return;
      }
      if (p.kept || (!p.links && !p.changed.length)) return;
      const now = issues.find((i) => i.number === issue.number);
      stillAsRead(now);
      if (p.t.from !== undefined && now.labels.includes('idea')) {
        const said = saidAs(now);
        if (!hub.comments(now.number).includes(said)) hub.write('POST', `issues/${now.number}/comments`, { body: said });
      }
      setLinks(now, parent, blockers);
      const change = {};
      if (p.changed.includes('title')) change.title = issue.title;
      if (p.changed.includes('body')) change.body = issue.body;
      if (p.changed.includes('labels')) change.labels = managed(issue.labels);
      if (!p.changed.length) return;
      stillAsRead(now); // again: the links took seconds, and this write replaces the whole text
      patch(now, change);
    }
  }

  const unclaim = (i) => patch(i, { body: refoot(i.body, { builder: null }), labels: managed(i.labels).filter((l) => l !== 'building') });

  /** `branches`: what others have checked out or pushed; `seen`: the caller looked at the ones named after this task. */
  function claim(ref, me, { branches = [], seen = false } = {}) {
    if (!BUILDER.test(me ?? '')) throw new Error('a claim is held under a plain name (letters, digits, dot, dash): --as <name>');
    const issues = hub.issues();
    const i = find(issues, ref);
    const faults = claimFaults(i, issues);
    if (faults.length) throw new Error(`${labelOf(i)} ${faults.join('; ')}`);
    const begun = begunOn(i, branches);
    if (begun.length && !seen) throw new Error(`${labelOf(i)} may be begun already, on ${begun.join(', ')}: look there first. Claim it with --seen only if that work is yours or given up`);
    stillAsRead(i);
    patch(i, { body: refoot(i.body, { builder: me }), labels: [...managed(i.labels), 'building'] });
    hub.sleep(RACE_MS);
    let now;
    try { now = hub.issues(); } catch (e) { throw new Error(`${labelOf(i)} is claimed, but whether another agent claimed at the same moment could not be read (${e.message}): release it and claim it again`); }
    // Two agents may have passed the check together. The same task: the last name written holds it. Two tasks that
    // collide, or one too many: of those claimed since we read, the higher number gives way. Both agents see the same.
    const mine = now.find((x) => x.number === i.number);
    const holder = footer(mine.body).builder;
    if (holder !== me) throw new Error(`${labelOf(i)} went to ${holder ?? 'nobody'} at the same moment: pick another`);
    const building = now.filter((x) => x !== mine && x.state === 'OPEN' && x.labels.includes('building'));
    const before = (b) => b.number < mine.number || issues.some((x) => x.number === b.number && x.labels.includes('building'));
    const ahead = building.filter(before);
    const rival = ahead.find((b) => collide(b, mine));
    if (rival || ahead.length >= WIP_LIMIT) {
      unclaim(mine);
      throw new Error(`${labelOf(i)} was given back: ${rival ? `#${rival.number} was claimed at the same moment and touches the same component` : `${WIP_LIMIT} others are being built`}`);
    }
    say(`${labelOf(i)} is being built by ${me}`);
  }

  function release(ref, me) {
    const i = find(hub.issues(), ref);
    const holder = footer(i.body).builder;
    if (!i.labels.includes('building') && !holder) throw new Error(`${labelOf(i)} is not being built`);
    if (holder && holder !== me) throw new Error(`${labelOf(i)} is being built by ${holder}, not ${me}; if that session is gone, release it with --as ${holder}`);
    stillAsRead(i);
    unclaim(i);
    say(`${labelOf(i)} released`);
  }

  function link(ref, { parent, add = [], drop = [] }) {
    if (parent === undefined && !add.length && !drop.length) throw new Error('say what to link: --parent, --blocked-by or --unblock');
    const issues = hub.issues();
    const i = find(issues, ref);
    const epic = parent === undefined ? undefined : parent === 'none' ? null : find(issues, parent);
    const adds = add.map((r) => find(issues, r));
    // A blocker that is no roadmap issue can still be dropped, by its number: that is how lint's own fault is fixed.
    const drops = drop.map((r) => numberIn(r) ?? find(issues, r).number);
    if (adds.includes(i)) throw new Error(`${labelOf(i)} cannot wait for itself`);
    const missing = drops.filter((n) => !i.blockedBy.some((b) => b.number === n));
    if (missing.length) throw new Error(`${labelOf(i)} does not wait for ${missing.map((n) => `#${n}`).join(', ')}`);
    const want = add.length || drop.length ? [...i.blockedBy.filter((b) => !drops.includes(b.number) && !adds.some((a) => a.number === b.number)), ...adds] : undefined;
    const before = new Set(lintAll(issues));
    const after = issues.map((x) => (x === i ? { ...x, ...(epic !== undefined && { parent: epic?.number ?? null }), ...(want && { blockedBy: want }) } : x));
    const worse = lintAll(after).filter((e) => !before.has(e));
    if (worse.length) throw new Error(`nothing was written:\n  ${worse.join('\n  ')}`);
    setLinks(i, epic, want);
    const waits = openBlockers(i, issues);
    const idle = adds.filter((a) => !waits.includes(a.number));
    say(`${labelOf(i)}: in ${i.parent ? `#${i.parent}` : 'no epic'}, waits for ${waits.map((n) => `#${n}`).join(', ') || 'nothing open'}${idle.length ? `  (already done: ${idle.map((a) => `#${a.number}`).join(', ')})` : ''}`);
  }

  function checkPublic(text) {
    const faults = publicFaults(text);
    if (faults.length) throw new Error(`nothing was written: the text ${faults.join('; ')}`);
  }

  /** Close any open issue by hand: as not planned, unless something still rests on it, or as `done`. */
  function close(ref, reason, { done = false } = {}) {
    if (!reason?.trim()) throw new Error('say why, in the file: the issue keeps it');
    checkPublic(reason);
    const issues = hub.issues();
    const n = numberIn(ref);
    const i = n ? issues.find((x) => x.number === n) ?? hub.issue(n) : find(issues, ref);
    if (i.state !== 'OPEN') throw new Error(`${labelOf(i)} is already closed`);
    if (done && !i.labels.includes('epic')) throw new Error(`${labelOf(i)} is no epic: a task is closed by the commit that finishes it (Closes #${i.number})`);
    const open = issues.filter((x) => x.state === 'OPEN');
    const refs = (xs) => xs.map(labelOf).join(', ');
    const children = open.filter((x) => x.parent === i.number);
    const waiting = open.filter((x) => x.blockedBy.some((b) => b.number === i.number));
    if (i.labels.includes('building')) throw new Error(`${labelOf(i)} is being built by ${footer(i.body).builder ?? 'somebody'}: release it first`);
    if (children.length) throw new Error(`${labelOf(i)} still has open tasks: ${refs(children)}`);
    if (waiting.length && !done) throw new Error(`${labelOf(i)} would never be built, and these wait for it: ${refs(waiting)}. Decide each first (link <ID> --unblock, or close it too)`);
    hub.write('POST', `issues/${i.number}/comments`, { body: `Closed as ${done ? 'done' : 'not planned'}: ${reason.trim()}` });
    hub.write('PATCH', `issues/${i.number}`, { state: 'closed', state_reason: done ? 'completed' : 'not_planned' });
    say(`${labelOf(i)} closed as ${done ? 'done' : 'not planned'}`);
  }

  /** IDs are stable: the only one that changes is the higher-numbered of two issues that took the same ID at once. */
  function renumber(ref) {
    const issues = hub.issues();
    const i = find(issues, ref);
    const twinOf = (id, all) => all.find((x) => x.number < i.number && x.labels.includes('roadmap') && titleIds(x.title).includes(id));
    const id = titleIds(i.title).find((x) => twinOf(x, issues));
    if (!id) throw new Error(`${labelOf(i)} has its ID to itself or had it first, and an ID never changes`);
    const free = nextId(issues, id[0]);
    stillAsRead(i);
    patch(i, { title: i.title.replace(new RegExp(`\\b${id}(?!\\d)`), free), ...(footer(i.body).id === id && { body: refoot(i.body, { id: free }) }) });
    say(`#${i.number} is ${free} now; ${id} is #${twinOf(id, issues).number}`);
    const again = twinOf(free, hub.issues());
    if (again) throw new Error(`${free} was taken by #${again.number} at the same moment: run renumber ${i.number} again`);
  }

  return {
    apply, claim, release, link, close, renumber,
    /** File an idea: the text's first line is its title. */
    idea(text) {
      const said = (text ?? '').replace(/\r/g, '').trim();
      const [title, ...rest] = said.split('\n');
      if (!title) throw new Error('the file is empty: its first line is the idea, in the words it was said');
      checkPublic(said);
      say(`idea filed as #${hub.write('POST', 'issues', { title, body: rest.join('\n').trim(), labels: ['idea'] }).number}`);
    },
    labels() {
      const have = new Set(hub.labels());
      for (const [name, [color, description]] of Object.entries(LABELS)) hub.write(have.has(name) ? 'PATCH' : 'POST', have.has(name) ? `labels/${encodeURIComponent(name)}` : 'labels', { name, color, description });
      say(`${Object.keys(LABELS).length} labels in step`);
    },
  };
}
