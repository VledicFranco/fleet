#!/usr/bin/env node
// The roadmap's one door for agents (docs/standards/roadmap.md, ADR-018): read it, check it and change it, so parents
// and blockers are GitHub's own links and never prose. The rules are in model.mjs, the changes in change.mjs, GitHub in
// github.mjs. Run it with no command for its usage.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { changer, exported, find } from './change.mjs';
import { github } from './github.mjs';
import { HORIZONS, WIP_LIMIT, footer, lanes, lintAll, nextId, openBlockers, ready, waitingForOwner, waves } from './model.mjs';

const USAGE = `node tools/roadmap/roadmap.mjs …
read    list | ready | waves | lint | show <ID> | next-id <letter> | export <ID> [<ID> …]
change  (each with the owner's yes: docs/standards/roadmap.md §4)
        apply <file.json> [--dry-run]
        link <ID> [--parent <ID or none>] [--blocked-by <ID,…>] [--unblock <ID or #n,…>]
        claim <ID> | release <ID>   [--as <name>, else this worktree's folder]
        idea "<title>" [--body <file>] | close <ID or #n> --reason "<why>" | labels`;

const horizon = (i) => HORIZONS.find((h) => i.labels.includes(h)) ?? '-';
const line = (i) => `#${i.number} ${i.title}  [${[horizon(i), ...['needs-owner', 'spike'].filter((l) => i.labels.includes(l)), ...(i.labels.includes('building') ? [`built by ${footer(i.body).builder ?? 'somebody'}`] : [])].join(', ')}]`;
const hash = (n) => `#${n}`;

function worktreeName() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('not in a git worktree: say who is building with --as <name>');
  return path.basename(r.stdout.trim());
}

/** What a read command prints, from the issues. */
export function report(cmd, issues, args = []) {
  const open = issues.filter((i) => i.state === 'OPEN');
  const road = open.filter((i) => i.labels.includes('roadmap'));
  const out = [];
  if (cmd === 'list') {
    const epics = road.filter((i) => i.labels.includes('epic'));
    for (const e of epics) out.push(line(e), ...road.filter((i) => i.parent === e.number).map((t) => `    ${line(t)}`));
    const loose = road.filter((i) => !i.labels.includes('epic') && !epics.some((e) => e.number === i.parent));
    if (loose.length) out.push('(no open epic)', ...loose.map((t) => `    ${line(t)}`));
    const ideas = open.filter((i) => i.labels.includes('idea'));
    if (ideas.length) out.push('ideas (the inbox)', ...ideas.map((t) => `    #${t.number} ${t.title}`));
  } else if (cmd === 'ready') {
    const building = road.filter((i) => i.labels.includes('building'));
    out.push(`Being built: ${building.length} of ${WIP_LIMIT}`, ...building.map((i) => `    ${line(i)}  touches: ${footer(i.body).touches.join(', ') || 'not said'}`));
    const all = ready(issues);
    for (const h of HORIZONS) {
      const mine = all.filter((i) => horizon(i) === h);
      if (!mine.length) continue;
      const { lanes: free, held } = lanes(mine, building);
      out.push('', h === 'now' ? 'Can be built now (one lane is built one task at a time; lanes run side by side):' : `Waits for nothing, but is ${h}: shape it and move it up before it is built:`);
      free.forEach((lane, k) => { for (const t of lane) out.push(`  lane ${k + 1}  ${line(t)}  touches: ${footer(t.body).touches.join(', ') || 'not said'}`); });
      for (const { task, by } of held) out.push(`  held    ${line(task)}  until ${by.map((b) => hash(b.number)).join(', ')} is done: same component`);
    }
    const owner = waitingForOwner(issues);
    if (owner.length) out.push('', 'Waits only for the owner:', ...owner.map((t) => `    ${line(t)}`));
  } else if (cmd === 'waves') {
    const w = waves(issues);
    const after = (t) => { const b = openBlockers(t, issues); return b.length ? `  after ${b.map(hash).join(', ')}` : ''; };
    w.waves.forEach((wave, k) => out.push(`Wave ${k + 1}`, ...wave.map((t) => `    ${line(t)}${after(t)}`)));
    if (w.outside.length) out.push('Waits for an open issue that is in no wave', ...w.outside.map((t) => `    ${line(t)}${after(t)}`));
    if (w.cycle.length) out.push(`Held by a cycle: ${w.cycle.map((t) => hash(t.number)).join(', ')}`);
  } else if (cmd === 'show') {
    const i = find(issues, args[0]);
    out.push(line(i), `state: ${i.state} · last edited ${i.updatedAt} · opened by ${i.author}`,
      `parent: ${i.parent ? hash(i.parent) : 'none'} · waits for: ${openBlockers(i, issues).map(hash).join(', ') || 'nothing open'} · blocks: ${open.filter((x) => x.blockedBy.some((b) => b.number === i.number)).map((b) => hash(b.number)).join(', ') || 'nothing'}`, '', i.body);
  }
  return out.join('\n');
}

export function main(argv, { hub = github(), say = console.log, name = worktreeName } = {}) {
  const [cmd, ...rest] = argv;
  const flag = (f) => { const k = rest.indexOf(f); if (k < 0) return undefined; if (rest[k + 1] === undefined || rest[k + 1].startsWith('--')) throw new Error(`${f} needs a value`); return rest[k + 1]; };
  const ids = (f) => flag(f)?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  const change = changer(hub, { say });
  if (['list', 'ready', 'waves', 'show'].includes(cmd)) { say(report(cmd, hub.issues(), rest)); return 0; }
  if (cmd === 'lint') {
    const issues = hub.issues();
    const errors = lintAll(issues);
    say(errors.length ? errors.map((e) => `✗ ${e}`).join('\n') : `✓ the roadmap: ${issues.filter((i) => i.state === 'OPEN' && i.labels.includes('roadmap')).length} open issues in shape`);
    return errors.length ? 1 : 0;
  }
  if (cmd === 'next-id') say(nextId(hub.issues(), rest[0] ?? ''));
  else if (cmd === 'export') { const issues = hub.issues(); say(JSON.stringify(rest.map((r) => exported(find(issues, r), issues)), null, 1)); }
  else if (cmd === 'apply') change.apply(JSON.parse(fs.readFileSync(rest.find((a) => !a.startsWith('--')) ?? '', 'utf8')), { dry: rest.includes('--dry-run') });
  else if (cmd === 'link') change.link(rest[0], { parent: flag('--parent'), add: ids('--blocked-by'), drop: ids('--unblock') });
  else if (cmd === 'claim' || cmd === 'release') change[cmd](rest[0], flag('--as') ?? name());
  else if (cmd === 'idea') change.idea(rest[0], flag('--body') ? fs.readFileSync(flag('--body'), 'utf8') : '');
  else if (cmd === 'close') change.close(rest[0], flag('--reason'));
  else if (cmd === 'labels') change.labels();
  else { say(USAGE); return cmd ? 2 : 0; }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`✗ ${e.message}`); process.exitCode = 1; }
}
