// Every change to the roadmap (docs/standards/roadmap.md §4: each one needs the owner's yes). A change is checked whole
// before its first write, an update keeps what it does not name, and an issue somebody edited meanwhile is not written.
import { LABELS, MANAGED, byId, claimFaults, fields, footer, lintAll, privateFaults, render, titleIds } from './model.mjs';

const ID = /^[A-Z]-\d+$/;
const labelOf = (i) => `#${i.number} ${titleIds(i.title).join(', ') || i.title}`;

/** An issue by task ID (`H-9`) or number (`#256`). */
export function find(issues, ref) {
  const n = /^#(\d+)$/.exec(String(ref ?? ''));
  const i = n ? issues.find((x) => x.number === Number(n[1])) : ID.test(ref ?? '') ? byId(issues, ref) : null;
  if (!i) throw new Error(`${ref ?? 'nothing'} is no issue of the roadmap (a task ID such as H-9, or #256)`);
  return i;
}

/** One task as the fields `apply` takes, so an update starts from what the issue says now. */
export function exported(i, issues) {
  const ref = (n) => { const x = issues.find((y) => y.number === n); return (x && titleIds(x.title)[0]) ?? `#${n}`; };
  const ids = titleIds(i.title);
  const { id: _footer, builder: _builder, ...rest } = fields(i.body);
  return { number: i.number, id: ids[0], ...(ids.length > 1 && { ids: ids.join(', ') }), title: i.title.slice(ids.join(', ').length + 2), labels: i.labels.filter((l) => MANAGED.includes(l) && l !== 'roadmap' && l !== 'building'), parent: i.parent ? ref(i.parent) : null, blockedBy: i.blockedBy.map((b) => ref(b.number)), ...rest };
}

export function changer(hub, { say = console.log } = {}) {
  /** Write an issue only if it still says what we read. */
  function patch(i, change) {
    const now = hub.get(`issues/${i.number}`);
    if (now.title !== i.title || (now.body ?? '').replace(/\r/g, '') !== i.body || now.state.toUpperCase() !== i.state) throw new Error(`${labelOf(i)} was edited since it was read: look at it again and retry`);
    const kept = now.labels.map((l) => l.name).filter((l) => !MANAGED.includes(l));
    hub.write('PATCH', `issues/${i.number}`, { ...change, ...(change.labels && { labels: [...kept, ...change.labels] }) });
    Object.assign(i, change, change.labels && { labels: [...kept, ...change.labels] });
  }

  /** Make the parent and the blockers GitHub's own links; both are found already. `undefined` leaves one as it is. */
  function setLinks(i, parent, blockers) {
    if (parent !== undefined && (parent?.number ?? null) !== i.parent) {
      if (i.parent) hub.write('DELETE', `issues/${i.parent}/sub_issue`, { sub_issue_id: i.id });
      if (parent) hub.write('POST', `issues/${parent.number}/sub_issues`, { sub_issue_id: i.id });
      i.parent = parent?.number ?? null;
    }
    if (blockers === undefined) return;
    for (const b of i.blockedBy) if (!blockers.some((w) => w.number === b.number)) hub.write('DELETE', `issues/${i.number}/dependencies/blocked_by/${b.id ?? hub.get(`issues/${b.number}`).id}`);
    for (const w of blockers) if (!i.blockedBy.some((b) => b.number === w.number)) hub.write('POST', `issues/${i.number}/dependencies/blocked_by`, { issue_id: w.id });
    i.blockedBy = blockers.map((w) => ({ number: w.number, state: w.state }));
  }

  /**
   * Create or update tasks: `number` updates that issue and keeps every field the task does not name; `from` turns that
   * idea into this task; neither creates one, whose ID must be free. Nothing is written unless all of it is right.
   */
  function apply(tasks, { dry = false } = {}) {
    const issues = hub.issues();
    const before = new Set(lintAll(issues));
    const after = issues.map((i) => ({ ...i }));
    const errors = [];
    const plan = [];
    for (const [k, t] of tasks.entries()) {
      const at = t.number ?? t.from;
      const have = at === undefined ? null : after.find((i) => i.number === at);
      const fail = (why) => errors.push(`${t.id ?? `task ${k + 1}`}: ${why}`);
      if (at !== undefined && !have) { fail(`#${at} is not on the roadmap or in the ideas inbox`); continue; }
      const old = have && t.number ? exported(have, after) : {};
      const id = t.id ?? old.id;
      if (!ID.test(id ?? '')) { fail('has no ID; take one from next-id'); continue; }
      if (have && have.state !== 'OPEN') { fail(`#${at} is closed: a finished task is not rewritten`); continue; }
      if (t.number && !titleIds(have.title).includes(id)) { fail(`#${at} is ${titleIds(have.title).join(', ') || 'no task'}, not ${id}`); continue; }
      if (t.from && !have.labels.includes('idea')) { fail(`#${at} is not an idea; to change a task give its \`number\``); continue; }
      const taken = byId(after, id);
      if (taken && taken !== have) { fail(`is already #${taken.number}: give \`"number": ${taken.number}\` to change it, or take the next free ID`); continue; }
      if (t.number) {
        const { id: _id, ...said } = fields(have.body);
        if (render({ ...said, id: old.id }).trim() !== have.body.trim()) { fail(`#${at} was edited by hand into a shape this tool would lose; put it back in shape on GitHub first`); continue; }
      }
      const whole = { ...old, builder: have ? footer(have.body).builder : undefined, ...t, id };
      if (!whole.title || /^[A-Z]-\d+:/.test(whole.title)) { fail('needs a title, without its ID'); continue; }
      let body;
      try { body = render(whole); } catch (e) { errors.push(e.message); continue; }
      const labels = ['roadmap', ...(whole.labels ?? []).filter((l) => l !== 'roadmap'), ...(have?.labels.includes('building') ? ['building'] : [])];
      const unknown = labels.filter((l) => !MANAGED.includes(l) || l === 'idea');
      if (unknown.length) { fail(`unknown label ${unknown.join(', ')}`); continue; }
      const issue = have ?? { number: -(k + 1), state: 'OPEN', parent: null, blockedBy: [] };
      Object.assign(issue, { title: `${whole.ids ?? id}: ${whole.title}`, body, labels });
      if (!have) after.push(issue);
      plan.push({ t, issue, real: issues.find((i) => i.number === at) });
    }
    for (const p of plan) {
      try {
        if (p.t.parent !== undefined) p.parent = p.t.parent ? find(after, p.t.parent) : null;
        if (p.t.blockedBy !== undefined) p.blockers = p.t.blockedBy.map((r) => find(after, r));
        if (p.blockers?.includes(p.issue)) throw new Error('cannot wait for itself');
        if (p.parent !== undefined) p.issue.parent = p.parent?.number ?? null;
        if (p.blockers) p.issue.blockedBy = p.blockers.map((w) => ({ number: w.number, state: w.state }));
      } catch (e) { errors.push(`${p.issue.title.split(':')[0]}: ${e.message}`); }
    }
    if (!errors.length) errors.push(...lintAll(after).filter((e) => !before.has(e)).map((e) => e.replace(/#-\d+/g, 'new')));
    if (errors.length) throw new Error(`nothing was written:\n  ${errors.join('\n  ')}`);

    for (const { issue, real, parent, blockers } of plan) {
      const links = [parent && `in ${titleIds(parent.title)[0]}`, blockers?.length && `after ${blockers.map((b) => titleIds(b.title)[0]).join(', ')}`].filter(Boolean).join(', ');
      const managed = (x) => x.labels.filter((l) => MANAGED.includes(l)).sort().join();
      const changed = real ? [real.title !== issue.title && 'title', real.body.trim() !== issue.body.trim() && 'body', managed(real) !== managed(issue) && 'labels'].filter(Boolean) : [];
      say(`${dry ? 'would ' : ''}${real ? `update #${real.number}${changed.length ? ` (${changed.join(', ')})` : ' (links only)'}` : 'create'}  ${issue.title}  [${issue.labels.join(', ')}]${links ? `  ${links}` : ''}`);
      if (dry) continue;
      if (real) { if (changed.length) patch(real, { title: issue.title, body: issue.body, labels: issue.labels.filter((l) => MANAGED.includes(l)) }); continue; }
      const made = hub.write('POST', 'issues', { title: issue.title, body: issue.body, labels: issue.labels });
      Object.assign(issue, { number: made.number, id: made.id, parent: null, blockedBy: [] });
    }
    if (dry) return;
    for (const { issue, real, parent, blockers } of plan) setLinks(real ?? issue, parent, blockers);
    const twins = lintAll(hub.issues()).filter((e) => /is also #/.test(e));
    if (twins.length) throw new Error(`written, but another agent took the same ID meanwhile; give yours the next free one:\n  ${twins.join('\n  ')}`);
  }

  function claim(ref, me) {
    const issues = hub.issues();
    const i = find(issues, ref);
    const faults = claimFaults(i, issues);
    if (faults.length) throw new Error(`${labelOf(i)} ${faults.join('; ')}`);
    patch(i, { body: render({ ...fields(i.body), builder: me }), labels: [...i.labels.filter((l) => MANAGED.includes(l)), 'building'] });
    const holder = footer(hub.get(`issues/${i.number}`).body).builder;
    if (holder !== me) throw new Error(`${labelOf(i)} went to ${holder} at the same moment: pick another`);
    say(`${labelOf(i)} is being built by ${me}`);
  }

  function release(ref, me) {
    const i = find(hub.issues(), ref);
    if (!i.labels.includes('building')) throw new Error(`${labelOf(i)} is not being built`);
    const holder = footer(i.body).builder;
    if (holder && holder !== me) throw new Error(`${labelOf(i)} is being built by ${holder}, not ${me}; if that session is gone, release it with --as ${holder}`);
    const { builder: _builder, ...rest } = fields(i.body);
    patch(i, { body: render(rest), labels: i.labels.filter((l) => MANAGED.includes(l) && l !== 'building') });
    say(`${labelOf(i)} released`);
  }

  function link(ref, { parent, add = [], drop = [] }) {
    const issues = hub.issues();
    const i = find(issues, ref);
    const epic = parent === undefined ? undefined : parent === 'none' ? null : find(issues, parent);
    const adds = add.map((r) => find(issues, r));
    // A blocker that is no roadmap issue can still be dropped, by its number: that is how lint's own fault is fixed.
    const drops = drop.map((r) => Number(/^#(\d+)$/.exec(r)?.[1] ?? find(issues, r).number));
    if (adds.includes(i)) throw new Error(`${labelOf(i)} cannot wait for itself`);
    const keep = i.blockedBy.filter((b) => !drops.includes(b.number) && !adds.some((a) => a.number === b.number)).map((b) => issues.find((x) => x.number === b.number) ?? b);
    const want = add.length || drop.length ? [...keep, ...adds] : undefined;
    const before = new Set(lintAll(issues));
    const after = issues.map((x) => (x === i ? { ...x, ...(epic !== undefined && { parent: epic?.number ?? null }), ...(want && { blockedBy: want.map((w) => ({ number: w.number, state: w.state })) }) } : x));
    const worse = lintAll(after).filter((e) => !before.has(e));
    if (worse.length) throw new Error(`nothing was written:\n  ${worse.join('\n  ')}`);
    setLinks(i, epic, want);
    say(`${labelOf(i)}: in ${i.parent ? `#${i.parent}` : 'no epic'}, waits for ${i.blockedBy.map((b) => `#${b.number}`).join(', ') || 'nothing'}`);
  }

  function checkPublic(text) {
    const faults = privateFaults(text);
    if (faults.length) throw new Error(`nothing was written: the text ${faults.join('; ')}`);
  }

  return {
    apply, claim, release, link,
    idea(title, body = '') {
      if (!title?.trim()) throw new Error('an idea needs a title, in the words it was said');
      checkPublic(`${title}\n${body}`);
      say(`idea filed as #${hub.write('POST', 'issues', { title: title.trim(), body, labels: ['idea'] }).number}`);
    },
    close(ref, reason) {
      const i = find(hub.issues(), ref);
      if (i.state !== 'OPEN') throw new Error(`${labelOf(i)} is already closed`);
      if (!reason?.trim()) throw new Error('say why, with --reason: the issue keeps it');
      checkPublic(reason);
      hub.write('POST', `issues/${i.number}/comments`, { body: `Closed as not planned: ${reason.trim()}` });
      hub.write('PATCH', `issues/${i.number}`, { state: 'closed', state_reason: 'not_planned' });
      say(`${labelOf(i)} closed`);
    },
    labels() {
      const have = new Set(hub.labels());
      for (const [name, [color, description]] of Object.entries(LABELS)) hub.write(have.has(name) ? 'PATCH' : 'POST', have.has(name) ? `labels/${encodeURIComponent(name)}` : 'labels', { name, color, description });
      say(`${Object.keys(LABELS).length} labels in step`);
    },
  };
}
