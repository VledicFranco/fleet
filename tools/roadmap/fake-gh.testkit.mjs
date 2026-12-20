// A stand-in for `gh` with one repository's issues in memory, for the roadmap's tests: no network, no login.
export function fakeGh(seed = [], { owner = 'the-owner', logins = ['the-owner'] } = {}) {
  const issues = new Map();
  const writes = [];
  let top = 0;
  const add = (i) => { const n = { number: ++top, state: 'open', body: '', labels: [], parent: null, blockedBy: [], comments: [], ...i }; top = Math.max(top, n.number); n.id = 9000 + n.number; issues.set(n.number, n); return n; };
  seed.forEach(add);
  const byDbId = (id) => [...issues.values()].find((i) => i.id === id);
  const rest = (i) => ({ number: i.number, id: i.id, title: i.title, body: i.body, state: i.state, labels: i.labels.map((name) => ({ name })) });
  const state = { issues, writes, beforePatch: null, add };
  function write(method, path, body, env) {
    if (env?.GH_TOKEN !== `token-of-${owner}`) throw new Error('403: this account cannot write here');
    writes.push(`${method} ${path}`);
    let m;
    if (method === 'POST' && path === 'issues') return rest(add(body));
    if ((m = /^issues\/(\d+)$/.exec(path)) && method === 'PATCH') { const i = issues.get(Number(m[1])); Object.assign(i, body); state.afterPatch?.(i); return rest(i); }
    if ((m = /^issues\/(\d+)\/comments$/.exec(path))) { issues.get(Number(m[1])).comments.push(body.body); return {}; }
    if ((m = /^issues\/(\d+)\/sub_issues$/.exec(path))) { byDbId(body.sub_issue_id).parent = Number(m[1]); return {}; }
    if ((m = /^issues\/(\d+)\/sub_issue$/.exec(path))) { byDbId(body.sub_issue_id).parent = null; return {}; }
    if ((m = /^issues\/(\d+)\/dependencies\/blocked_by$/.exec(path))) { issues.get(Number(m[1])).blockedBy.push(byDbId(body.issue_id).number); return {}; }
    if ((m = /^issues\/(\d+)\/dependencies\/blocked_by\/(\d+)$/.exec(path))) { const i = issues.get(Number(m[1])); i.blockedBy = i.blockedBy.filter((n) => issues.get(n).id !== Number(m[2])); return {}; }
    throw new Error(`fake gh has no ${method} ${path}`);
  }
  state.gh = (args, { input, env } = {}) => {
    if (args[0] === 'repo') return JSON.stringify({ owner: { login: owner }, name: 'a-repo' });
    if (args[0] === 'auth') { const who = args[args.indexOf('--user') + 1]; if (!logins.includes(who)) throw new Error('no such login, token gho_secretsecret'); return `token-of-${who}\n`; }
    if (args[1] === 'graphql') {
      const label = args.find((a) => a.startsWith('label=')).slice(6);
      const nodes = [...issues.values()].filter((i) => i.labels.includes(label)).map((i) => ({ number: i.number, title: i.title, state: i.state.toUpperCase(), updatedAt: 'then', databaseId: i.id, body: i.body, author: { login: owner }, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: i.parent ? { number: i.parent } : null, blockedBy: { nodes: i.blockedBy.map((n) => ({ number: n, state: issues.get(n).state.toUpperCase() })) } }));
      return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } });
    }
    const method = args[1] === '-X' ? args[2] : 'GET';
    const path = (method === 'GET' ? args[1] : args[3]).replace(`repos/${owner}/a-repo/`, '');
    if (method === 'GET') return JSON.stringify(rest(issues.get(Number(/^issues\/(\d+)$/.exec(path)[1]))));
    return JSON.stringify(write(method, path, input && JSON.parse(input), env));
  };
  return state;
}
