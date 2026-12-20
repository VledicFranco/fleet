#!/usr/bin/env node
// The roadmap's one door for agents (docs/standards/roadmap.md, ADR-017): read it, check it and change it through
// GitHub's API, so parents and blockers are GitHub's own links and never prose. The rules are in model.mjs.
//   node tools/roadmap/roadmap.mjs list | ready | waves | lint | show <ID> | next-id <letter>      (read only)
//   node tools/roadmap/roadmap.mjs labels | apply <file.json> [--dry-run] | link <ID> … | claim <ID> | release <ID>
// Writes act as the repository's owner account when the active gh account cannot write (gh keeps both logins).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { HORIZONS, LABELS, MANAGED, WIP_LIMIT, byId, footer, lanes, lintAll, nextId, ready, render, titleIds, waves } from './model.mjs';

let repo = null;
let writeEnv = null;

function gh(args, { input, env } = {}) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input, env: env ?? process.env, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`gh did not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

function repository() {
  repo ??= JSON.parse(gh(['repo', 'view', '--json', 'owner,name']));
  return { owner: repo.owner.login, name: repo.name, path: `repos/${repo.owner.login}/${repo.name}` };
}

/** The environment for a write: the active account when it can push, else the owner account's token, handed only to gh. */
function asWriter() {
  if (writeEnv) return writeEnv;
  const { owner, path } = repository();
  if (JSON.parse(gh(['api', path, '--jq', '.permissions.push']))) return (writeEnv = process.env);
  const token = gh(['auth', 'token', '--user', owner]).trim();
  if (!token) throw new Error(`the active gh account cannot write here and gh holds no login for ${owner}`);
  return (writeEnv = { ...process.env, GH_TOKEN: token });
}

const api = (method, route, body) => {
  const out = gh(['api', '-X', method, `${repository().path}/${route}`, ...(body ? ['--input', '-'] : [])], { input: body && JSON.stringify(body), env: asWriter() });
  spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},700)']); // GitHub limits how fast one account may write
  return out.trim() ? JSON.parse(out) : null;
};

const QUERY = `query($owner:String!,$name:String!,$label:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,after:$after,labels:[$label],states:[OPEN,CLOSED]){pageInfo{hasNextPage endCursor} nodes{number title state updatedAt databaseId body author{login} labels(first:30){nodes{name}} parent{number} blockedBy(first:50){nodes{number state}}}}}}`;

/** Every issue labelled `roadmap` or `idea`, open and closed, with its parent and blockers. */
export function fetchIssues() {
  const { owner, name } = repository();
  const all = new Map();
  for (const label of ['roadmap', 'idea']) {
    for (let after = null; ;) {
      const page = JSON.parse(gh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `label=${label}`, ...(after ? ['-f', `after=${after}`] : [])])).data.repository.issues;
      for (const n of page.nodes) all.set(n.number, { number: n.number, title: n.title, state: n.state, updatedAt: n.updatedAt, id: n.databaseId, body: n.body, author: n.author?.login, labels: n.labels.nodes.map((l) => l.name), parent: n.parent?.number ?? null, blockedBy: n.blockedBy.nodes });
      if (!page.pageInfo.hasNextPage) break;
      after = page.pageInfo.endCursor;
    }
  }
  return [...all.values()].sort((a, b) => a.number - b.number);
}

const horizon = (i) => HORIZONS.find((h) => i.labels.includes(h)) ?? '-';
const line = (i) => `#${i.number} ${i.title}  [${[horizon(i), ...['needs-owner', 'spike', 'building'].filter((l) => i.labels.includes(l))].join(', ')}]`;

function find(issues, id) {
  const i = byId(issues, id);
  if (!i) throw new Error(`no roadmap issue carries ${id}`);
  return i;
}

function setLabels(issue, labels, issues) {
  const keep = issue.labels.filter((l) => !MANAGED.includes(l));
  api('PUT', `issues/${issue.number}/labels`, { labels: [...keep, ...labels] });
  if (issues) issue.labels = [...keep, ...labels];
}

/** Make an issue's parent and blockers what the spec says, adding and removing GitHub's own links. */
function link(issues, issue, { parent, blockedBy }) {
  if (parent !== undefined) {
    const want = parent ? find(issues, parent) : null;
    if (issue.parent && issue.parent !== want?.number) api('DELETE', `issues/${issue.parent}/sub_issue`, { sub_issue_id: issue.id });
    if (want && issue.parent !== want.number) api('POST', `issues/${want.number}/sub_issues`, { sub_issue_id: issue.id });
    issue.parent = want?.number ?? null;
  }
  if (blockedBy !== undefined) {
    const want = blockedBy.map((id) => find(issues, id));
    for (const b of issue.blockedBy) if (!want.some((w) => w.number === b.number)) api('DELETE', `issues/${issue.number}/dependencies/blocked_by/${issues.find((x) => x.number === b.number)?.id ?? api('GET', `issues/${b.number}`).id}`);
    for (const w of want) if (!issue.blockedBy.some((b) => b.number === w.number)) api('POST', `issues/${issue.number}/dependencies/blocked_by`, { issue_id: w.id });
    issue.blockedBy = want.map((w) => ({ number: w.number, state: w.state }));
  }
}

/**
 * Create or update issues from a file of tasks: [{ id, title, labels, parent, blockedBy, outcome, moves, screen, ac,
 * check, bounds, pointers, questions, owner, done, left, touches, appetite }] (or `body` instead of the fields).
 * A task whose ID an issue already carries is updated; a new one is created. Links are made once every issue exists.
 */
function apply(file, dry) {
  const tasks = JSON.parse(fs.readFileSync(file, 'utf8'));
  const issues = fetchIssues();
  for (const t of tasks) {
    const title = `${t.ids ?? t.id}: ${t.title}`;
    const body = t.body ?? render(t);
    const labels = ['roadmap', ...(t.labels ?? [])];
    const have = byId(issues, t.id);
    if (dry) { console.log(`${have ? `update #${have.number}` : 'create'}  ${title}  [${labels.join(', ')}]${t.parent ? `  in ${t.parent}` : ''}${t.blockedBy?.length ? `  after ${t.blockedBy.join(', ')}` : ''}`); continue; }
    if (!have) {
      const made = api('POST', 'issues', { title, body, labels });
      issues.push({ number: made.number, title, state: 'OPEN', id: made.id, body, labels, parent: null, blockedBy: [] });
      console.log(`created #${made.number} ${title}`);
    } else {
      if (have.title !== title || (have.body ?? '').replace(/\r/g, '').trim() !== body.trim()) { api('PATCH', `issues/${have.number}`, { title, body }); console.log(`updated #${have.number} ${title}`); }
      if ([...have.labels].filter((l) => MANAGED.includes(l)).sort().join() !== [...labels].sort().join()) setLabels(have, labels, issues);
      Object.assign(have, { title, body });
    }
  }
  if (dry) return;
  for (const t of tasks) link(issues, find(issues, t.id), { parent: t.parent, blockedBy: t.blockedBy });
  console.log(`${tasks.length} task(s) applied; check with: node tools/roadmap/roadmap.mjs lint`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const flag = (name) => { const k = rest.indexOf(name); return k < 0 ? undefined : rest[k + 1]; };
  if (cmd === 'labels') {
    const have = new Set(JSON.parse(gh(['label', 'list', '--limit', '200', '--json', 'name'])).map((l) => l.name));
    for (const [name, [color, description]] of Object.entries(LABELS)) {
      api(have.has(name) ? 'PATCH' : 'POST', have.has(name) ? `labels/${encodeURIComponent(name)}` : 'labels', { name, color, description });
    }
    return console.log(`${Object.keys(LABELS).length} labels in step`);
  }
  if (cmd === 'apply') return apply(rest.find((a) => !a.startsWith('--')), rest.includes('--dry-run'));
  const issues = fetchIssues();
  const open = issues.filter((i) => i.state === 'OPEN');
  if (cmd === 'list') {
    const road = open.filter((i) => i.labels.includes('roadmap'));
    for (const e of road.filter((i) => i.labels.includes('epic'))) {
      console.log(line(e));
      for (const t of road.filter((i) => i.parent === e.number)) console.log(`    ${line(t)}`);
    }
    const loose = road.filter((i) => !i.labels.includes('epic') && !i.parent);
    if (loose.length) console.log(`(no epic)\n${loose.map((t) => `    ${line(t)}`).join('\n')}`);
    const ideas = open.filter((i) => i.labels.includes('idea'));
    if (ideas.length) console.log(`ideas (the inbox)\n${ideas.map((t) => `    #${t.number} ${t.title}`).join('\n')}`);
  } else if (cmd === 'ready') {
    const all = ready(issues);
    const building = open.filter((i) => i.labels.includes('building'));
    console.log(`Being built: ${building.length} of ${WIP_LIMIT}${building.map((i) => `\n    ${line(i)}`).join('')}`);
    for (const h of HORIZONS) {
      const mine = all.filter((i) => horizon(i) === h);
      if (!mine.length) continue;
      console.log(`\nReady, ${h} (a lane is built one task at a time; lanes run side by side):`);
      lanes(mine).forEach((lane, k) => { for (const t of lane) console.log(`  lane ${k + 1}  ${line(t)}  touches: ${footer(t.body).touches.join(', ') || 'not said'}`); });
    }
  } else if (cmd === 'waves') {
    const w = waves(issues);
    w.waves.forEach((wave, k) => console.log(`Wave ${k + 1}\n${wave.map((t) => `    ${line(t)}${t.blockedBy.filter((b) => b.state === 'OPEN').length ? `  after ${t.blockedBy.filter((b) => b.state === 'OPEN').map((b) => `#${b.number}`).join(', ')}` : ''}`).join('\n')}`));
    if (w.cycle.length) console.log(`In a cycle: ${w.cycle.map((t) => `#${t.number}`).join(', ')}`);
  } else if (cmd === 'lint') {
    const errors = lintAll(issues);
    console.log(errors.length ? errors.map((e) => `✗ ${e}`).join('\n') : `✓ the roadmap: ${open.filter((i) => i.labels.includes('roadmap')).length} open issues in shape`);
    process.exitCode = errors.length ? 1 : 0;
  } else if (cmd === 'show') {
    const i = find(issues, rest[0]);
    const blocking = issues.filter((x) => x.blockedBy.some((b) => b.number === i.number));
    console.log(`${line(i)}\nstate: ${i.state} · last edited ${i.updatedAt} · opened by ${i.author}\nparent: ${i.parent ? `#${i.parent}` : 'none'} · blocked by: ${i.blockedBy.map((b) => `#${b.number} (${b.state.toLowerCase()})`).join(', ') || 'nothing'} · blocks: ${blocking.map((b) => `#${b.number}`).join(', ') || 'nothing'}\n\n${i.body}`);
  } else if (cmd === 'next-id') {
    console.log(nextId(issues, rest[0]));
  } else if (cmd === 'link') {
    const i = find(issues, rest[0]);
    const add = flag('--blocked-by'), drop = flag('--unblock'), parent = flag('--parent');
    const ids = i.blockedBy.map((b) => titleIds(issues.find((x) => x.number === b.number).title)[0]);
    link(issues, i, { parent, blockedBy: add || drop ? [...new Set([...ids, ...(add ? add.split(',') : [])])].filter((id) => !(drop ?? '').split(',').includes(id)) : undefined });
    console.log(`#${i.number}: parent ${i.parent ? `#${i.parent}` : 'none'}, blocked by ${i.blockedBy.map((b) => `#${b.number}`).join(', ') || 'nothing'}`);
  } else if (cmd === 'claim' || cmd === 'release') {
    const i = find(issues, rest[0]);
    const building = open.filter((x) => x.labels.includes('building'));
    if (cmd === 'claim') {
      if (i.labels.includes('building')) throw new Error(`${rest[0]} is already being built: pick another`);
      if (i.blockedBy.some((b) => b.state === 'OPEN')) throw new Error(`${rest[0]} is blocked by ${i.blockedBy.filter((b) => b.state === 'OPEN').map((b) => `#${b.number}`).join(', ')}`);
      if (building.length >= WIP_LIMIT) throw new Error(`${building.length} tasks are being built, the limit: finish one first`);
    }
    setLabels(i, [...i.labels.filter((l) => MANAGED.includes(l) && l !== 'building'), ...(cmd === 'claim' ? ['building'] : [])]);
    console.log(`#${i.number} ${cmd === 'claim' ? 'is yours to build' : 'released'}`);
  } else {
    console.log('usage: roadmap.mjs list | ready | waves | lint | show <ID> | next-id <letter> | labels | apply <file.json> [--dry-run]\n       | link <ID> [--parent <ID>] [--blocked-by <ID,…>] [--unblock <ID,…>] | claim <ID> | release <ID>');
    process.exitCode = cmd ? 2 : 0;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`✗ ${e.message}`); process.exitCode = 1; }
}
