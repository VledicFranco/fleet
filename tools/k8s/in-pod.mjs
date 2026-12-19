// Runs inside a hub pod (piped to `node -`), where the owner token already is: no token ever leaves the pod.
//   release <ref>   asks for a release and follows it until the hub and every node run it (exit 1 when it fails)
//   status          what the hub, the nodes and the datastores say
//   seed            a logged-in fake account and one idle worker (test environments, fake-claude only)
import fs from 'node:fs';

const [cmd, arg] = process.argv.slice(2);
const token = process.env.FLEET_OWNER_TOKEN || JSON.parse(fs.readFileSync('/data/hub/secrets.json', 'utf8')).ownerToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body) {
  const r = await fetch(`http://127.0.0.1:7300${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${method} ${p}: ${r.status} ${data.error ?? ''}`), { status: r.status });
  return data;
}
async function until(what, seconds, f) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) {
    const v = await f().catch((e) => { if (e.final) throw e; });
    if (v) return v;
  }
  throw new Error(`timed out after ${seconds} s waiting for ${what}`);
}
const fail = (m) => { throw Object.assign(new Error(m), { final: true }); };

async function release(ref) {
  const t0 = Date.now();
  const { release: sha } = await api('POST', '/api/release', { ref });
  const said = new Set();
  await until(`the hub to run ${sha.slice(0, 12)}`, 1500, async () => {
    const s = await api('GET', '/api/fleet');
    for (const e of s.events ?? []) {
      if (!String(e.kind).includes('release') || Date.parse(e.at ?? 0) < t0 - 2000 || said.has(e.id)) continue;
      said.add(e.id);
      if (e.data?.release === sha && /failed|rolled-back/.test(e.kind)) fail(`${e.kind}: ${e.data.error ?? e.data.reason ?? ''}`);
    }
    return s.hub.release === sha && !s.hub.releasing;
  });
  console.log(`hub    ${sha.slice(0, 12)}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  await until('the nodes to follow', 3900, async () => {
    const { hub } = await api('GET', '/api/release').then((h) => ({ hub: h }));
    if (hub.rollout?.release !== sha) return false;
    if (hub.rollout.state === 'failed') fail(`the nodes' rollout failed: ${JSON.stringify(hub.rollout.nodes)}`);
    return hub.rollout.state === 'done';
  });
  for (const n of (await api('GET', '/api/release')).rollout.nodes) console.log(`node   ${n.name}: ${n.state}${n.detail ? ` (${n.detail})` : ''}`);
  console.log(`done   in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

async function status() {
  const s = await api('GET', '/api/fleet');
  console.log(`hub        ${s.hub.release ?? 'the image\'s checkout'}${s.hub.releasing ? ' (releasing)' : ''}`);
  for (const n of s.nodes) console.log(`node       ${n.name}: ${n.online ? 'online' : 'offline'}, ${n.release ?? 'a checkout'}`);
  console.log(`accounts   ${s.accounts.length}, sessions ${s.sessions.length}`);
  console.log(`datastores ${JSON.stringify(await api('GET', '/api/datastores').catch((e) => e.message))}`);
}

async function seed() {
  const state = () => api('GET', '/api/fleet');
  const session = (id, ok) => until(`session ${id}`, 30, async () => (await state()).sessions.find((x) => x.id === id && ok(x)));
  const node = (await until('a node', 30, async () => (await state()).nodes.find((n) => n.online)));
  const name = `seed-${Date.now().toString(36)}`;
  const account = await api('POST', '/api/accounts', { nodeId: node.id, name });
  const login = await api('POST', `/api/accounts/${account.id}/login`);
  const keys = async (id, body) => { await api('POST', `/api/sessions/${id}/keys`, body); await sleep(250); };
  await session(login.id, (x) => x.gate === 'onboarding');
  await keys(login.id, { keys: ['enter'] });
  await session(login.id, (x) => x.gate === 'login');
  for (const b of [{ keys: ['enter'] }, { data: `CODE-${name}` }, { keys: ['enter'] }, { keys: ['enter'] }]) await keys(login.id, b);
  await until('the login', 30, async () => (await state()).accounts.find((a) => a.id === account.id && a.status === 'ready'));
  const worker = await api('POST', '/api/sessions', { nodeId: node.id, cwd: '/work', name: `worker-${name}` });
  if ((await session(worker.id, (x) => x.gate === 'trust' || x.state === 'idle')).gate === 'trust') await keys(worker.id, { keys: ['down', 'enter'] });
  await session(worker.id, (x) => x.state === 'idle');
  console.log(`seeded: account ${name}, worker ${worker.name} (idle)`);
}

try { await { release, status, seed }[cmd](arg); } catch (e) { console.error(`${cmd}: ${e.message}`); process.exit(1); }
