// The Docker deployment's security properties (deploy/docker/README.md, «Security»), read from the files compose and
// Docker read: the stores are the hub's alone, the hub's page is on loopback, the node holds no privilege, and the
// node's seccomp profile is Docker's default plus exactly Fleet's one rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLEET_RULE, serialize, withFleetRule } from '../../deploy/docker/make-seccomp.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../deploy/docker');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

/**
 * The block YAML these compose files use: mappings, `- scalar` lists, scalars (quotes taken off), `{}`, and flow
 * lists kept as their text. Anything else throws, so a file this cannot read fails the test instead of passing it.
 */
function parseYaml(text) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const noComment = raw.replace(/(^|\s)#.*$/, '');
    if (!noComment.trim()) continue;
    lines.push({ indent: noComment.length - noComment.trimStart().length, text: noComment.trim() });
  }
  const scalar = (s) => {
    if (s === '{}') return {};
    if (s === '[]') return [];
    if (/^".*"$/.test(s) || /^'.*'$/.test(s)) return s.slice(1, -1);
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null') return null;
    return s;
  };
  let i = 0;
  const block = (indent) => {
    const first = lines[i];
    if (first.text.startsWith('- ')) {
      const list = [];
      while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith('- ')) {
        const item = lines[i].text.slice(2).trim();
        if (/^[\w.-]+:(\s|$)/.test(item) && !/^"/.test(item)) throw new Error(`unsupported list of mappings: ${item}`);
        list.push(scalar(item));
        i += 1;
      }
      return list;
    }
    const map = {};
    while (i < lines.length && lines[i].indent === indent) {
      const m = /^([\w.-]+):(?:\s+(.*))?$/.exec(lines[i].text);
      if (!m) throw new Error(`unsupported line: ${lines[i].text}`);
      i += 1;
      if (m[2] !== undefined && m[2] !== '') map[m[1]] = scalar(m[2]);
      else map[m[1]] = i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null;
    }
    if (i < lines.length && lines[i].indent > indent) throw new Error(`bad indentation: ${lines[i].text}`);
    return map;
  };
  const doc = block(0);
  if (i !== lines.length) throw new Error(`unread line: ${lines[i].text}`);
  return doc;
}

const master = parseYaml(read('compose.master.yml'));
const masterDev = parseYaml(read('compose.master.dev.yml'));
const node = parseYaml(read('compose.node.yml'));
const nodeLocal = parseYaml(read('compose.node.local.yml'));

test('the parser reads what compose files hold, and refuses what it does not know', () => {
  assert.deepEqual(parseYaml('a:\n  b: "x" # c\n  l:\n    - 1\n    - "y"\n  e: {}\n'), { a: { b: 'x', l: ['1', 'y'], e: {} } });
  assert.throws(() => parseYaml('a:\n  - b: c\n'), /unsupported/);
  assert.throws(() => parseYaml('a: b\n   c: d\n'), /indentation|unread/);
});

test('MongoDB and Postgres publish no port and are only on the internal stores network, with the hub', () => {
  const { services, networks } = master;
  for (const s of ['mongo', 'postgres']) {
    assert.equal(services[s].ports, undefined, `${s} publishes no port in compose.master.yml`);
    assert.deepEqual(services[s].networks, ['stores'], `${s} is only on stores`);
  }
  assert.equal(networks.stores.internal, true, 'stores is internal');
  assert.deepEqual([...services.hub.networks].sort(), ['default', 'stores']);
  for (const [name, s] of Object.entries(services)) {
    if ((s.networks ?? ['default']).includes('stores')) assert.ok(['hub', 'mongo', 'postgres'].includes(name), `${name} must not join stores`);
  }
  // A node on this computer joins the master's default network: never the stores'.
  assert.equal(nodeLocal.networks.default.external, true);
  assert.equal(nodeLocal.networks.default.name, master.networks.default.name);
  assert.equal(node.services.node.networks, undefined, 'the node joins no extra network');
  assert.equal(nodeLocal.services.node.networks, undefined, 'the local node joins no extra network');
});

test('the dev override publishes the stores on loopback only, never on the master\'s network', () => {
  for (const s of ['mongo', 'postgres']) {
    for (const p of masterDev.services[s].ports) assert.match(p, /^127\.0\.0\.1:/, `${s}: ${p}`);
    assert.ok(!masterDev.services[s].networks.includes('default'), `${s} stays off the master's network`);
  }
  // Every network the stores join here is a fresh one of this project: never named after or bound to another.
  for (const s of ['mongo', 'postgres']) {
    for (const n of masterDev.services[s].networks.filter((n) => n !== 'stores')) {
      assert.deepEqual(masterDev.networks[n], {}, `${n}: no name, no external, nothing but its own`);
    }
  }
  assert.equal(masterDev.networks.default, undefined, 'the override leaves the master network alone');
});

test('the path of the owner\'s domains file reaches the hub as it is written', () => {
  assert.ok(master.services.hub.environment.includes('FLEET_DOMAINS'), 'dropped, a path that leads nowhere would start a hub without domains');
});

test("the hub's page is published on 127.0.0.1 by default", () => {
  const ports = master.services.hub.ports;
  assert.equal(ports.length, 1);
  assert.match(ports[0], /^\$\{FLEET_BIND:-127\.0\.0\.1\}:/);
});

test('the node runs with the seccomp profile, no-new-privileges and every capability dropped but SYS_CHROOT', () => {
  const n = node.services.node;
  assert.ok(n.security_opt.includes('seccomp=${FLEET_SECCOMP:-./seccomp-chrome.json}'));
  assert.ok(n.security_opt.includes('no-new-privileges:true'));
  assert.deepEqual(n.cap_drop, ['ALL']);
  assert.deepEqual(n.cap_add, ['SYS_CHROOT'], "only Chrome's chroot (compose.node.yml says why)");
  assert.equal(n.privileged, undefined);
  for (const svc of [n, nodeLocal.services.node]) {
    for (const k of ['pid', 'ipc', 'network_mode', 'userns_mode', 'user', 'devices', 'group_add', 'volumes_from', 'sysctls', 'privileged', 'cap_add']) {
      if (svc === n && k === 'cap_add') continue;
      assert.equal(svc[k], undefined, k);
    }
  }
  assert.equal(nodeLocal.services.node.volumes, undefined, 'the local override mounts nothing more');
  // SYS_CHROOT is harmless only because nothing in the container runs as root: the image's user, no device, no socket.
  assert.deepEqual(n.volumes, ['fleet-node-data:/data', '${FLEET_WORK:-./work}:/work'], 'only its data and the work folder');
  const dockerfile = read('Dockerfile');
  const nodeStage = dockerfile.slice(dockerfile.indexOf('AS node'));
  assert.equal([...nodeStage.matchAll(/^USER (\S+)/gm)].at(-1)?.[1], 'fleet', "the node stage's last USER is fleet");
});

test("seccomp-chrome.json is Docker's default profile plus exactly Fleet's one rule", () => {
  const text = read('seccomp-chrome.json');
  const profile = JSON.parse(text);
  const fleet = profile.syscalls.filter((r) => String(r.comment ?? '').startsWith('Fleet:'));
  assert.equal(fleet.length, 1, 'one Fleet rule');
  assert.deepEqual(fleet[0], { ...FLEET_RULE, names: [...FLEET_RULE.names] }, 'clone, setns, unshare: nothing more');
  assert.equal(text, serialize(withFleetRule(profile)), 'the file is what make-seccomp.mjs makes');
  // Without Fleet's rule it has Docker's shape: those calls allowed only to CAP_SYS_ADMIN or with restricted flags.
  const docker = profile.syscalls.filter((r) => r !== fleet[0]);
  assert.equal(profile.defaultAction, 'SCMP_ACT_ERRNO');
  for (const r of docker) {
    if (r.action !== 'SCMP_ACT_ALLOW' || !r.names.some((n) => ['clone', 'clone3', 'setns', 'unshare'].includes(n))) continue;
    assert.ok(r.includes?.caps?.includes('CAP_SYS_ADMIN') || r.args?.length, `Docker's rule for ${r.names.join(',')} is gated`);
  }
  for (const n of ['mount', 'bpf', 'ptrace', 'chroot']) {
    assert.ok(!docker.some((r) => r.action === 'SCMP_ACT_ALLOW' && r.names.includes(n) && !r.includes?.caps && !r.includes?.minKernel), `${n} stays gated`);
  }
  assert.ok(withFleetRule(withFleetRule(profile)).syscalls.filter((r) => r.comment === FLEET_RULE.comment).length === 1, 'idempotent');
});
