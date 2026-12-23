// Runs inside a hub pod (piped to `node -`), where the owner token already is: no token ever leaves the pod.
//   release <ref>   asks for a release and follows it until the hub and every node run it (exit 1 when it fails)
//   status          what the hub, the nodes and the datastores say
//   look            the same for whoever checks a release, as JSON for look.mjs (every session and why Lysica is not awake)
//   seed            a logged-in fake account, one idle worker and a connection of every plugin (test environments only)
//   providers <sha> the stand-ins for what the plugins read, from that release's code (test environments only)
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const [cmd, arg] = process.argv.slice(2);
const token = process.env.FLEET_OWNER_TOKEN || JSON.parse(fs.readFileSync('/data/hub/secrets.json', 'utf8')).ownerToken;
const STAND_INS = 'http://127.0.0.1:7390/';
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
  console.log(`vault      ${await api('GET', '/api/vault').then((v) => `open, ${v.secrets.length} secrets`, (e) => e.message)}`);
  console.log(`datastores ${JSON.stringify(await api('GET', '/api/datastores').catch((e) => e.message))}`);
}

/**
 * Picked field by field: no path, no secret and no word of a session leaves the pod. `names`: what may not be said of a line
 * of the log either; look.mjs prints none. Lysica's `lastError` is an error's text, of which it says only the kind.
 */
async function look() {
  const { hub, nodes, sessions, accounts } = await api('GET', '/api/fleet'), { session, asleep, keeper } = await api('GET', '/api/lysica');
  const computer = Object.fromEntries(nodes.map((n) => [n.id, n.name]));
  console.log(JSON.stringify({
    hub: { release: hub.release, releasing: !!hub.releasing },
    computers: nodes.map(({ name, online, release, connectedAt, lastSeen }) => ({ name, online, release, connectedAt, lastSeen })),
    sessions: sessions.map(({ id, role, nodeId, state, gate, stateAt, updatedAt }) => ({ id, role, computer: computer[nodeId], state, gate, at: stateAt ?? updatedAt })),
    lysica: { session: session?.id, asleep, enabled: keeper.enabled, state: keeper.state, reason: keeper.reason, lastError: keeper.lastError, nextTryAt: keeper.nextTryAt },
    names: [...accounts.flatMap((a) => [a.name, a.email]), ...sessions.map((s) => s.name)].filter(Boolean),
  }));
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
  await connect();
}

/** The connections each stand-in says to begin with; a release from before plugins has none, and a second seed adds none. */
async function connect() {
  const { plugins } = await api('GET', '/api/plugins').catch(() => ({ plugins: [] }));
  const { seeds = [] } = plugins.length ? await (await fetch(STAND_INS)).json() : {};
  const wanted = seeds.filter((s) => plugins.some((p) => p.id === s.plugin && !p.instances.length));
  for (const { plugin, title, values, code } of wanted) {
    const { id } = await api('POST', '/api/plugins/connections', { plugin, title, values });
    if (!code) continue;
    const { url } = await api('POST', `/api/plugins/connections/${id}/login`, { page: 'http://127.0.0.1:7300' });
    await api('POST', '/api/plugins/login', { state: new URL(url).searchParams.get('state'), code });
  }
  if (wanted.length) console.log(`seeded: ${wanted.map((s) => `${s.plugin} ${s.title}`).join(', ')}`);
}

async function providers(sha) {
  const dir = `/data/keeper/releases/${sha}`, bin = 'packages/fake-providers/bin/fake-providers.mjs', note = '/tmp/fake-providers.pid';
  const is = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(bin); } catch { return false; } };
  const before = fs.existsSync(note) ? Number(fs.readFileSync(note, 'utf8')) : 0;
  if (is(before)) { process.kill(before); await until('the old stand-ins to end', 10, async () => !is(before)); }
  if (!fs.existsSync(`${dir}/${bin}`)) return;
  const child = spawn(process.execPath, [bin], { cwd: dir, detached: true, stdio: 'ignore' });
  child.unref();
  fs.writeFileSync(note, String(child.pid));
  await until('the stand-ins', 20, async () => (await fetch(STAND_INS)).ok);
}

try { await { release, status, look, seed, providers }[cmd](arg); } catch (e) { console.error(`${cmd}: ${e.message}`); process.exit(1); }
