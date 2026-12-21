#!/usr/bin/env node
// The roadmap's one door for agents (docs/standards/roadmap.md, ADR-018): read it, check it and change it, so parents
// and blockers are GitHub's own links and never prose. The rules are in model.mjs, the changes in change.mjs, GitHub in
// github.mjs. Run it with no command for its usage.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { liveBranches } from './branches.mjs';
import { changer, exported, find } from './change.mjs';
import { github } from './github.mjs';
import { HORIZONS, WIP_LIMIT, begunOn, collide, footer, holds, lanes, lintAll, nextId, openBlockers, ready, titleIds, waitingForOwner, waves } from './model.mjs';

const USAGE = `node tools/roadmap/roadmap.mjs …
read    list | ready | waves | lint | show <ID> | next-id <letter> | export <ID> [<ID> …] [--out <file>]
change  (each with the owner's yes: docs/standards/roadmap.md §4; text comes from a file, never from the command line)
        apply <file.json> [--dry-run]
        link <ID> [--parent <ID or none>] [--blocked-by <ID,…>] [--unblock <ID or number,…>]
        claim <ID> [--seen: you looked at the branches named after it] | release <ID>   [--as <name>, else this worktree's folder]
        idea <file> | close <ID or number> <file with why> [--done] | renumber <number> | labels`;

/** Each command's arguments (at least, at most) and flags (true: it takes a value). Anything else is refused. */
const COMMANDS = {
  list: [0, 0], ready: [0, 0], waves: [0, 0], lint: [0, 0], show: [1, 1], 'next-id': [1, 1], export: [1, Infinity, { '--out': true }],
  apply: [1, 1, { '--dry-run': false }], link: [1, 1, { '--parent': true, '--blocked-by': true, '--unblock': true }],
  claim: [1, 1, { '--as': true, '--seen': false }], release: [1, 1, { '--as': true }], idea: [1, 1], close: [2, 2, { '--done': false }], renumber: [1, 1], labels: [0, 0],
};

/** The words after a command as { args, flags }, or an error: a mistyped --dry-run must never become a real run. */
export function parse(cmd, words) {
  const [min, max, known = {}] = COMMANDS[cmd];
  const args = [], flags = {};
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    if (!w.startsWith('-')) { args.push(w); continue; }
    if (!Object.hasOwn(known, w)) throw new Error(`${cmd} has no ${w}${Object.keys(known).length ? ` (it has ${Object.keys(known).join(', ')})` : ''}`);
    if (w in flags) throw new Error(`${w} is given twice: name every value in one, separated by commas`);
    if (!known[w]) { flags[w] = true; continue; }
    const v = words[++k];
    if (v === undefined || v.startsWith('-')) throw new Error(`${w} needs a value`);
    flags[w] = v;
  }
  if (args.length < min || args.length > max) throw new Error(`${cmd} takes ${min === max ? min : `${min} or more`} argument(s), not ${args.length}`);
  return { args, flags };
}

const horizon = (i) => HORIZONS.find((h) => i.labels.includes(h)) ?? '-';
const line = (i) => `#${i.number} ${i.title}  [${[horizon(i), ...['needs-owner', 'spike'].filter((l) => i.labels.includes(l)), ...(i.labels.includes('building') ? [`built by ${footer(i.body).builder ?? 'somebody'}`] : [])].join(', ')}]`;

/** Who claims, unless told: the worktree this tool is in, never the folder the shell happens to be in. */
export const worktreeName = () => path.basename(path.resolve(import.meta.dirname, '../..'));

/** What a read command prints, from the issues and the branches others work on. */
export function report(cmd, issues, args = [], { branches = [], now = Date.now() } = {}) {
  const hash = (n) => `#${n} ${titleIds(issues.find((i) => i.number === n)?.title)[0] ?? ''}`.trim();
  const after = (t) => { const b = openBlockers(t, issues); return b.length ? `  after ${b.map(hash).join(', ')}` : ''; };
  /** The tasks that cannot start before it, those that wait through their epic included. */
  const waiting = (i) => road.filter((x) => !x.labels.includes('epic') && openBlockers(x, issues).includes(i.number)).length;
  const wait = (i) => (waiting(i) ? `  ${waiting(i)} wait for it` : '');
  const begun = (i) => (i.labels.includes('building') ? [] : begunOn(i, branches));
  const on = (i) => (begun(i).length ? `  on ${begun(i).join(', ')}` : '');
  const old = (i) => { const days = Math.floor((now - Date.parse(i.updatedAt)) / 864e5); return days >= 90 ? `  untouched for ${days} days` : ''; };
  const open = issues.filter((i) => i.state === 'OPEN');
  const road = open.filter((i) => i.labels.includes('roadmap'));
  const out = [];
  if (cmd === 'list') {
    const epics = road.filter((i) => i.labels.includes('epic'));
    for (const e of epics) out.push(line(e), ...road.filter((i) => i.parent === e.number).map((t) => `    ${line(t)}${old(t)}`));
    const loose = road.filter((i) => !i.labels.includes('epic') && !epics.some((e) => e.number === i.parent));
    if (loose.length) out.push('(no open epic)', ...loose.map((t) => `    ${line(t)}${old(t)}`));
    const ideas = open.filter((i) => i.labels.includes('idea'));
    if (ideas.length) out.push('ideas (the inbox)', ...ideas.map((t) => `    #${t.number} ${t.title}`));
  } else if (cmd === 'ready') {
    const building = road.filter((i) => i.labels.includes('building'));
    const more = Math.max(0, WIP_LIMIT - building.length);
    out.push(`Being built: ${building.length} of ${WIP_LIMIT}, so ${more} more can be claimed`, ...building.map((i) => `    ${line(i)}  touches: ${footer(i.body).touches.join(', ') || 'not said'}`));
    const started = road.filter((i) => !i.labels.includes('epic') && begun(i).length);
    if (started.length) out.push('', 'Perhaps begun, though nobody claimed it (a branch has its name): look there before you start it', ...started.map((i) => `    ${line(i)}${after(i)}${wait(i)}${on(i)}`));
    const beside = (t) => { const by = started.filter((s) => collide(s, t)); return by.length ? `  look first at ${by.map((b) => hash(b.number)).join(', ')}, perhaps begun: same component` : ''; };
    const all = ready(issues).filter((i) => !started.includes(i));
    for (const h of HORIZONS) {
      const mine = all.filter((i) => horizon(i) === h);
      if (!mine.length) continue;
      const { lanes: free, held } = lanes(mine, building);
      out.push('', h === 'now' ? `${more ? 'Can be built now' : 'Free, but the limit is reached: one being built lands or is released first'} (one lane is built one task at a time; lanes run side by side):` : `Waits for nothing, but is ${h}: shape it and move it up before it is built:`);
      free.forEach((lane, k) => { for (const t of lane) out.push(`  lane ${k + 1}  ${line(t)}  touches: ${footer(t.body).touches.join(', ') || 'not said'}${wait(t)}${beside(t)}`); });
      for (const { task, by } of held) out.push(`  held    ${line(task)}  until ${by.map((b) => hash(b.number)).join(', ')} is done: same component`);
    }
    const owner = waitingForOwner(issues);
    if (owner.length) out.push('', 'Waits only for the owner:', ...owner.map((t) => `    ${line(t)}`));
  } else if (cmd === 'waves') {
    const w = waves(issues);
    w.waves.forEach((wave, k) => out.push(`Wave ${k + 1}`, ...wave.map((t) => `    ${line(t)}${after(t)}`)));
    if (w.outside.length) out.push('In no wave: waits for an issue that will not be built, or behind a cycle', ...w.outside.map((t) => `    ${line(t)}${after(t)}`));
    if (w.cycle.length) out.push(`Wait for each other: ${w.cycle.map((t) => hash(t.number)).join(', ')}`);
  } else if (cmd === 'show') {
    const i = find(issues, args[0]);
    const tasks = i.labels.includes('epic') ? road.filter((t) => t.parent === i.number) : [];
    out.push(line(i), `state: ${i.state} · last edited ${i.updatedAt} · opened by ${i.author}`,
      `parent: ${i.parent ? hash(i.parent) : 'none'} · waits for: ${openBlockers(i, issues).map(hash).join(', ') || 'nothing open'} · blocks: ${open.filter((x) => x.blockedBy.some((b) => b.number === i.number && holds(b))).map((b) => hash(b.number)).join(', ') || 'nothing'}`,
      ...(begun(i).length ? [`perhaps begun on: ${begun(i).join(', ')}`] : []), ...(tasks.length ? ['its open tasks:', ...tasks.map((t) => `    ${line(t)}${after(t)}${on(t)}`)] : []), '', i.body);
  }
  return out.join('\n');
}

export function main(argv, { hub = github(), say = console.log, name = worktreeName, branches = liveBranches, read = (file) => fs.readFileSync(file, 'utf8'), write = (file, text) => fs.writeFileSync(file, text, { flag: 'wx' }) } = {}) {
  const [cmd, ...words] = argv;
  if (!Object.hasOwn(COMMANDS, cmd ?? '')) { say(USAGE); return cmd ? 2 : 0; }
  const { args, flags } = parse(cmd, words);
  const ids = (f) => flags[f]?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  const change = changer(hub, { say });
  if (['list', 'ready', 'waves', 'show'].includes(cmd)) say(report(cmd, hub.issues(), args, { branches: ['ready', 'show'].includes(cmd) ? branches() : [] }));
  else if (cmd === 'lint') {
    const issues = hub.issues();
    const errors = lintAll(issues);
    say(errors.length ? errors.map((e) => `✗ ${e}`).join('\n') : `✓ the roadmap: ${issues.filter((i) => i.state === 'OPEN' && i.labels.includes('roadmap')).length} open issues in shape`);
    return errors.length ? 1 : 0;
  } else if (cmd === 'next-id') say(nextId(hub.issues(), args[0]));
  else if (cmd === 'export') {
    const issues = hub.issues();
    const text = JSON.stringify(args.map((r) => exported(find(issues, r), issues)), null, 1);
    if (flags['--out']) { write(flags['--out'], text); say(`${args.length} in ${flags['--out']}`); } else say(text);
  }
  else if (cmd === 'apply') change.apply(JSON.parse(read(args[0])), { dry: flags['--dry-run'] });
  else if (cmd === 'link') change.link(args[0], { parent: flags['--parent'], add: ids('--blocked-by'), drop: ids('--unblock') });
  else if (cmd === 'claim') change.claim(args[0], flags['--as'] ?? name(), { branches: branches(), seen: flags['--seen'] });
  else if (cmd === 'release') change.release(args[0], flags['--as'] ?? name());
  else if (cmd === 'idea') change.idea(read(args[0]));
  else if (cmd === 'close') change.close(args[0], read(args[1]), { done: flags['--done'] });
  else if (cmd === 'renumber') change.renumber(args[0]);
  else change.labels();
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`✗ ${e.message}`); process.exitCode = 1; }
}
