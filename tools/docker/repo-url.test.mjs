// deploy/docker/repo-url.sh: the one check of FLEET_REPO_URL (ADR-012). The image's build and every start run it; a URL
// with a credential would land in /data/repo's git config, which every session on a node can read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../deploy/docker');
const script = path.join(dir, 'repo-url.sh');
const run = (...args) => spawnSync('sh', [script, ...args], { encoding: 'utf8' });

const allowed = [
  'https://github.com/VledicFranco/fleet.git',
  'ssh://git@github.com/Org/repo.git',
  'git@github.com:Org/repo.git',
  'ssh://git@github.com:22/Org/repo.git',
  'ssh://git@[fe80::1]:22/Org/repo.git',
  'https://[::1]/repo.git',
  'file:///opt/fleet',
  '/opt/fleet',
];
const refused = [
  'https://someone@example.com/o/r.git',
  'HTTPS://someone@example.com/o/r.git',
  'https://x-access-token:someone@example.com/o/r.git',
  'https::https://someone@example.com/o/r.git',
  'persistent-https::https://someone@example.com/o/r.git',
  'ext::git-remote-https origin https://someone@example.com/o/r.git',
  ' https://someone@example.com/o/r.git',
  '\thttps://github.com/o/r.git',
  'https://u@[::1]/r.git',
  'ssh://u:secret@[::1]:22/r.git',
  'https://github.com/o/r.git?access_token=secret',
  'https://github.com/o/r.git#secret',
  'someone:secret@example.com:o/r.git',
  'https://some one:secret@example.com/r.git',
  '',
  // Two lines: Windows cannot pass a newline in an argument to MSYS sh (it cuts the argument there); Linux, where the
  // image runs and local CI tests, can.
  ...(process.platform === 'win32' ? [] : ['https://github.com/o/r.git\nhttps://someone@example.com/o/r.git']),
];

test('repo-url.sh allows public and ssh URLs', () => {
  for (const u of allowed) {
    const r = run('check', u);
    assert.equal(r.status, 0, `${u}: ${r.stderr}`);
  }
});

test('repo-url.sh refuses a credential, a query or fragment, and spaces or control characters, and never prints the token', () => {
  for (const u of refused) {
    const r = run('check', u);
    assert.equal(r.status, 2, `refused: ${JSON.stringify(u)}`);
    assert.ok(!/someone|secret/.test(r.stderr), `no user name or token in: ${r.stderr}`);
  }
});

test('repo-url.sh show takes out user info, query and fragment, and leaves a clean URL as it is', () => {
  assert.equal(run('show', 'https://someone:secret@example.com/o/r.git').stdout.trim(), 'https://example.com/o/r.git');
  assert.equal(run('show', 'https::https://someone@example.com/o/r.git').stdout.trim(), 'https::https://example.com/o/r.git');
  assert.equal(run('show', 'https://github.com/o/r.git?access_token=secret').stdout.trim(), 'https://github.com/o/r.git?<removed>');
  assert.equal(run('show', allowed[0]).stdout.trim(), allowed[0]);
});

test('the image build and the entrypoint both use repo-url.sh, and no second copy of the check exists', () => {
  const dockerfile = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
  const entrypoint = fs.readFileSync(path.join(dir, 'entrypoint.sh'), 'utf8');
  assert.match(dockerfile, /sh \/src\/deploy\/docker\/repo-url\.sh check "\$FLEET_REPO_URL" \\\n && git -C \/src remote set-url origin/, 'the committed copy, before the URL is written');
  assert.match(dockerfile, /install -m 0755 \/opt\/fleet\/deploy\/docker\/repo-url\.sh \/usr\/local\/bin\/fleet-repo-url/);
  assert.match(entrypoint, /fleet-repo-url check "\$FLEET_REPO_URL"/);
  for (const [name, text] of [['Dockerfile', dockerfile], ['entrypoint.sh', entrypoint]]) {
    assert.ok(!/grep -E\w* '[^']*https\?/.test(text), `${name} holds no copy of the pattern`);
  }
});
