// The roadmap's way to GitHub: `gh`, and nothing else. Reads use the active account. Every write is made as the account
// that owns the repository, never as whichever one is active: an issue another account opened is data, not the
// roadmap (ADR-009, decision 4). The owner's login is gh's own; it goes to gh in its environment and is never printed.
// The repository is the one this file is checked out from, wherever the command is run.
import { spawnSync } from 'node:child_process';

/** Where and with what gh runs: github.com and this checkout's repository, whatever the shell or its folder say. */
export function ghRuns(env, token) {
  const { GH_REPO: _repo, ...rest } = env;
  return { cwd: import.meta.dirname, env: { ...rest, GH_HOST: 'github.com', ...(token && { GH_TOKEN: token }) } };
}

function runGh(args, { input, token } = {}) {
  const r = spawnSync('gh', args, { ...ghRuns(process.env, token), encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`gh did not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`gh ${args[0]} ${args[1] ?? ''}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

const ISSUE = 'number title state stateReason updatedAt databaseId body author{login} labels(first:50){nodes{name}} parent{number} blockedBy(first:50){nodes{number state stateReason databaseId}}';
const ALL = `query($owner:String!,$name:String!,$label:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,after:$after,labels:[$label],states:[OPEN,CLOSED]){pageInfo{hasNextPage endCursor} nodes{${ISSUE}}}}}`;
const ONE = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){${ISSUE}}}}`;

/** A client for this checkout's repository. `gh` and `sleep` are replaced in tests. */
export function github({ gh = runGh, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  let repo = null, token = null;
  const where = () => (repo ??= (({ owner, name }) => ({ owner: owner.login, name }))(JSON.parse(gh(['repo', 'view', '--json', 'owner,name']))));
  function ownersToken() {
    if (token) return token;
    const { owner } = where();
    try { token = gh(['auth', 'token', '--hostname', 'github.com', '--user', owner]).trim(); } catch { /* said below, without gh's words */ }
    if (!token) throw new Error(`gh holds no login for ${owner}, who owns this repository; only that account writes the roadmap (gh auth login)`);
    return token;
  }
  const query = (text, ...more) => JSON.parse(gh(['api', 'graphql', '-f', `query=${text}`, '-f', `owner=${where().owner}`, '-f', `name=${where().name}`, ...more])).data.repository;
  const read = (n) => ({
    number: n.number, title: n.title, state: n.state, reason: n.stateReason, updatedAt: n.updatedAt, id: n.databaseId, body: (n.body ?? '').replace(/\r/g, ''),
    author: n.author?.login, foreign: n.author?.login !== where().owner, labels: n.labels.nodes.map((l) => l.name), parent: n.parent?.number ?? null,
    blockedBy: n.blockedBy.nodes.map((b) => ({ number: b.number, state: b.state, reason: b.stateReason, id: b.databaseId })),
  });
  const route = (path) => `repos/${where().owner}/${where().name}/${path}`;
  return {
    sleep,
    /** One issue, whatever its labels; a pull request is none. */
    issue: (number) => read(query(ONE, '-F', `number=${number}`).issue),
    comments: (number) => JSON.parse(gh(['api', route(`issues/${number}/comments?per_page=100`)])).map((c) => c.body.replace(/\r/g, '')),
    write(method, path, body) {
      const out = gh(['api', '-X', method, route(path), ...(body ? ['--input', '-'] : [])], { input: body && JSON.stringify(body), token: ownersToken() });
      sleep(700); // GitHub limits how fast one account may write
      return out.trim() ? JSON.parse(out) : null;
    },
    labels: () => JSON.parse(gh(['label', 'list', '--limit', '200', '--json', 'name'])).map((l) => l.name),
    /** Every issue labelled `roadmap` or `idea`, open and closed, with its parent and blockers. */
    issues() {
      const all = new Map();
      for (const label of ['roadmap', 'idea']) {
        for (let after = null; ;) {
          const page = query(ALL, '-f', `label=${label}`, ...(after ? ['-f', `after=${after}`] : [])).issues;
          for (const n of page.nodes) all.set(n.number, read(n));
          if (!page.pageInfo.hasNextPage) break;
          after = page.pageInfo.endCursor;
        }
      }
      return [...all.values()].sort((a, b) => a.number - b.number);
    },
  };
}
