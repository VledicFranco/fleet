// A stand-in for `gh` with one repository's issues in memory, for the roadmap's tests: no network, no login. Set `onWrite`
// to act at a write (another agent's edit, a failure), `onRead` to act when the whole list is read, `onLook` when one
// issue is. As on GitHub, `updatedAt` does not move when a parent or a blocker changes.
export function fakeGh(seed = [], { owner = 'the-owner', logins = ['the-owner'], page = 100 } = {}) {
  const issues = new Map();
  const state = { issues, writes: [], bodies: [], labels: ['bug', 'roadmap'], onWrite: null, onRead: null, onLook: null };
  let clock = 0;
  const touch = (i) => { i.updatedAt = `t${++clock}`; };
  state.add = (i) => {
    const number = i.number ?? Math.max(0, ...issues.keys()) + 1;
    const n = { state: 'open', reason: null, author: owner, body: '', labels: [], parent: null, blockedBy: [], comments: [], ...i, number, id: 9000 + number };
    touch(n);
    issues.set(number, n);
    return n;
  };
  /** Somebody else's edit on GitHub. */
  state.edit = (number, change) => { const i = issues.get(number); Object.assign(i, change); touch(i); };
  seed.forEach(state.add);
  const at = (n) => issues.get(Number(n));
  const byDbId = (id) => [...issues.values()].find((i) => i.id === Number(id));
  const node = (i) => ({
    number: i.number, title: i.title, state: i.state.toUpperCase(), stateReason: i.reason, updatedAt: i.updatedAt, databaseId: i.id, body: i.body, author: { login: i.author }, labels: { nodes: i.labels.map((name) => ({ name })) },
    parent: i.parent ? { number: i.parent } : null, blockedBy: { nodes: i.blockedBy.map((n) => ({ number: n, state: at(n).state.toUpperCase(), stateReason: at(n).reason, databaseId: at(n).id })) },
  });
  const rest = (i) => ({ number: i.number, id: i.id, title: i.title, body: i.body, state: i.state, labels: i.labels.map((name) => ({ name })) });

  function write(method, path, body, token) {
    if (token !== `token-of-${owner}`) throw new Error('403: this account cannot write here');
    state.onWrite?.(`${method} ${path}`, body);
    state.writes.push(`${method} ${path}`);
    state.bodies.push(body);
    const m = /^(issues|labels)(?:\/([^/]+))?(?:\/(.+))?$/.exec(path);
    const route = `${method} ${m?.[1]}${m?.[2] ? '/x' : ''}${m?.[3] ? `/${m[3].replace(/\d+$/, 'n')}` : ''}`;
    if (route === 'POST issues') return rest(state.add(body));
    if (route === 'POST labels') { state.labels.push(body.name); return {}; }
    if (route === 'PATCH labels/x') { if (!state.labels.includes(m[2])) throw new Error('404: no such label'); return {}; }
    const i = at(m[2]);
    if (!i) throw new Error(`404: ${path}`);
    if (route === 'PATCH issues/x') { const { state_reason: reason, ...now } = body; Object.assign(i, now, reason && { reason: reason.toUpperCase() }); touch(i); return rest(i); }
    if (route === 'POST issues/x/comments') { i.comments.push(body.body); touch(i); return {}; }
    if (route === 'POST issues/x/sub_issues') { const c = byDbId(body.sub_issue_id); if (c.parent && !body.replace_parent) throw new Error('422: already has a parent'); c.parent = i.number; return {}; }
    if (route === 'DELETE issues/x/sub_issue') { const c = byDbId(body.sub_issue_id); if (c.parent !== i.number) throw new Error('404: not its sub-issue'); c.parent = null; return {}; }
    if (route === 'POST issues/x/dependencies/blocked_by') { i.blockedBy.push(byDbId(body.issue_id).number); return {}; }
    if (route === 'DELETE issues/x/dependencies/blocked_by/n') { const b = byDbId(path.split('/').pop()).number; if (!i.blockedBy.includes(b)) throw new Error('404: not a blocker'); i.blockedBy = i.blockedBy.filter((n) => n !== b); return {}; }
    throw new Error(`the fake gh has no ${method} ${path}`);
  }

  state.gh = (args, { input, token } = {}) => {
    if (args[0] === 'repo') return JSON.stringify({ owner: { login: owner }, name: 'a-repo' });
    if (args[0] === 'label') return JSON.stringify(state.labels.map((name) => ({ name })));
    if (args[0] === 'auth') { const who = args[args.indexOf('--user') + 1]; if (!logins.includes(who)) throw new Error('no such login (gho_secret)'); return `token-of-${who}\n`; }
    if (args[1] === 'graphql') {
      const given = (name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
      if (given('number')) {
        state.onLook?.();
        const i = at(given('number'));
        if (!i || i.pull) throw new Error(`Could not resolve to an Issue with the number of ${given('number')}.`);
        return JSON.stringify({ data: { repository: { issue: node(i) } } });
      }
      if (given('label') === 'roadmap' && !given('after')) state.onRead?.();
      const all = [...issues.values()].filter((i) => i.labels.includes(given('label')));
      const from = Number(given('after') ?? 0);
      const nodes = all.slice(from, from + page).map(node);
      return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: from + page < all.length, endCursor: String(from + page) }, nodes } } } });
    }
    const [method, path] = args[1] === '-X' ? [args[2], args[3]] : ['GET', args[1]];
    const local = path.replace(`repos/${owner}/a-repo/`, '');
    if (method !== 'GET') return JSON.stringify(write(method, local, input && JSON.parse(input), token));
    const i = at(/^issues\/(\d+)\/comments\?per_page=100$/.exec(local)?.[1]);
    if (!i) throw new Error(`404: ${local}`);
    return JSON.stringify(i.comments.map((body) => ({ body })));
  };
  return state;
}
