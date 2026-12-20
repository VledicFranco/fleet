// Which domain a folder is in, and what the hub warns of (A-14, ADR-021).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DomainsFile, type NodeInfo } from '@fleet/protocol';
import type { AskFolder } from './ask.ts';
import { domainOf } from './match.ts';
import { folderWarnings, nameWarnings } from './warnings.ts';

const { domains } = DomainsFile.parse({ domains: [
  { id: 'home', name: 'Home', folders: [{ path: '/home/me' }, { path: 'C:\\Users\\me' }], accounts: ['mine'] },
  { id: 'bakery', name: 'The bakery', folders: [{ path: '/home/me/code/bakery' }, { path: '/work', node: 'desktop' }], accounts: ['team', 'mine'], secrets: ['shop', 'till'] },
  { id: 'band', name: 'The band', folders: [{ path: '/work', node: 'laptop' }] },
] });

test('a folder is in the domain with the deepest folder around it; in none, it is in the one built in', () => {
  const at = (cwd: string, node?: string, os = 'linux x64') => domainOf(domains, { cwd, node, os });
  assert.equal(at('/home/me'), 'home');
  assert.equal(at('/home/me/code/other'), 'home');
  assert.equal(at('/home/me/code/bakery'), 'bakery');
  assert.equal(at('/home/me/code/bakery/site/src'), 'bakery');
  assert.equal(at('/home/me/code/bakery-2'), 'home', 'a name that starts the same is another folder');
  assert.equal(at('/home'), 'default', 'a folder around a domain\'s is not in it');
  assert.equal(at('/srv/x'), 'default');
  assert.equal(domainOf([], { cwd: '/home/me' }), 'default', 'without a file, everything (AC-2)');
  assert.equal(domainOf([...domains].reverse(), { cwd: '/home/me/code/bakery' }), 'bakery', 'the order in the file does not matter');
});

test('a folder with a computer\'s name counts on that one only', () => {
  assert.deepEqual(['desktop', 'laptop', 'tablet', undefined].map((node) => domainOf(domains, { cwd: '/work/x', node })), ['bakery', 'band', 'default', 'default']);
});

test('letter case tells folders apart on Linux, not on Windows or macOS; on Windows / and \\ are one', () => {
  assert.equal(domainOf(domains, { cwd: '/home/me/Code/Bakery', os: 'linux arm64' }), 'home');
  assert.equal(domainOf(domains, { cwd: '/home/me/Code/Bakery', os: 'darwin arm64' }), 'bakery');
  assert.equal(domainOf(domains, { cwd: 'c:/users/ME/x', os: 'win32 x64' }), 'home');
});

test('what the file names and Fleet does not have is warned of; secrets only when the vault can say', () => {
  const known = { nodes: new Set(['desktop']), accounts: new Set(['mine']) };
  const said = ['bakery has the account team, and Fleet has none of that name', 'band has a folder on the computer laptop, and no computer of Fleet has that name'];
  assert.deepEqual(nameWarnings(domains, known), said);
  assert.deepEqual(nameWarnings(domains, { ...known, secrets: new Set(['shop']) }).filter((w) => !said.includes(w)), ['bakery has the secret till, and the vault has none of that name']);
});

test('a secret kept for a plugin is warned of, in the vault or not: no session of the domain would be given it', () => {
  const { domains: shop } = DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', secrets: ['shop', 'plugin.mail.password', 'Plugin-Key.mail'] }] });
  const known = { nodes: new Set<string>(), accounts: new Set<string>() };
  assert.deepEqual(nameWarnings(shop, known), [], 'a vault that is not open: no secret was checked');
  assert.deepEqual(nameWarnings(shop, { ...known, secrets: new Set(['shop', 'plugin.mail.password']) }), [
    'bakery has the secret plugin.mail.password, a name kept for a plugin: no session is ever given it',
    'bakery has the secret Plugin-Key.mail, a name kept for a plugin: no session is ever given it',
  ]);
});

test('a folder is asked of the connected computers: a link names the folder to write, a missing one is said once', async () => {
  const computer = (name: string, os = 'linux x64', online = true) => ({ id: `id-${name}`, name, os, online, roots: ['/code', 'C:\\code'] }) as NodeInfo;
  const asked: string[] = [];
  const answers: Record<string, Awaited<ReturnType<AskFolder>>> = {
    'id-desktop /home/me': { cwd: '/home/me' }, 'id-desktop /home/me/code/bakery': { cwd: '/mnt/disk/bakery' }, 'id-desktop /work': { refused: 'cwd does not exist: /work' },
    'id-mac /home/me': { cwd: '/Home/Me' }, 'id-mac /home/me/code/bakery': { refused: 'cwd does not exist: /home/me/code/bakery' },
    'id-pc C:\\Users\\me': { refused: 'cwd C:\\Users\\me is outside the allowed roots' },
  };
  const ask: AskFolder = async (nodeId, path) => { asked.push(`${nodeId} ${path}`); return answers[`${nodeId} ${path}`] ?? null; };
  assert.deepEqual(await folderWarnings(domains, [computer('desktop'), computer('mac', 'darwin arm64'), computer('pc', 'win32 x64')], ask), [
    'home has the folder C:\\Users\\me, and no computer connected now runs sessions there',
    'bakery has the folder /home/me/code/bakery, which on desktop is /mnt/disk/bakery (a link, a short name or other capitals): write that one, or its sessions are in another domain',
    'bakery has the folder /work on desktop, which runs no session there: cwd does not exist: /work',
  ]);
  assert.ok(!asked.includes('id-pc /home/me') && !asked.some((a) => a.startsWith('id-mac /work')), 'only the computers it may be on');
  const both = [computer('desktop'), computer('pc', 'win32 x64')];
  assert.deepEqual(await folderWarnings(domains, both, async () => null), [], 'a computer that did not answer says nothing of a folder');
  asked.length = 0;
  assert.deepEqual(await folderWarnings(domains, [computer('desktop', 'linux x64', false), computer('pc', 'win32 x64', false)], ask), []);
  assert.deepEqual(asked, [], 'one that is away is not asked');
  assert.deepEqual(await folderWarnings(domains, [], ask), []);
});

test('a folder is on no computer only when each of them says so: one that did not answer may have it', async () => {
  const { domains: shop } = DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: '/srv/shop' }] }] });
  const two = ['old', 'new'].map((name) => ({ id: name, name, os: 'linux x64', online: true, roots: ['/code'] }) as NodeInfo);
  const refused = { refused: 'cwd does not exist: /srv/shop' };
  const warned = (old: Awaited<ReturnType<AskFolder>>) => folderWarnings(shop, two, async (nodeId) => (nodeId === 'old' ? old : refused));
  assert.deepEqual(await warned(refused), ['bakery has the folder /srv/shop, and no computer connected now runs sessions there']);
  assert.deepEqual(await warned(null), [], 'too old to be asked');
  assert.deepEqual(await warned({ stillAt: '/srv/shop' }), ['old did not say in time what the folder /srv/shop is (if it is on a server, is that on?), and was asked about no other after it']);
  assert.deepEqual(await warned({ cwd: '/srv/shop' }), []);
  assert.deepEqual(await warned({ cwd: '/srv/Shop' }), ['bakery has the folder /srv/shop, which on old is /srv/Shop (a link, a short name or other capitals): write that one, or its sessions are in another domain'], 'a wrong capital where case counts, as in a container with a folder mounted from Windows');
});

test('a folder around a computer\'s root is right there, unasked: its sessions are below the root; one beside the root is still warned of', async () => {
  const asked: string[] = [];
  // As a computer answers (workdirs.resolve): no session runs outside its roots.
  const ask: AskFolder = async (nodeId, path) => { asked.push(`${nodeId} ${path}`); return { refused: `cwd ${path} is outside the allowed roots` }; };
  const warned = async (os: string, roots: string[], ...paths: string[]) => {
    asked.length = 0;
    const { domains: mine } = DomainsFile.parse({ domains: [{ id: 'home', name: 'Home', folders: paths.map((path) => ({ path, node: 'pc' })) }] });
    return { said: await folderWarnings(mine, [{ id: 'pc', name: 'pc', os, online: true, roots } as NodeInfo], ask), asked: [...asked] };
  };
  const right = { said: [], asked: [] };
  assert.deepEqual(await warned('linux x64', ['/srv/x', '/home/me/code'], '/home/me', '/home/me/code/', '/'), right);
  assert.deepEqual(await warned('win32 x64', ['C:\\Users\\Me\\Code'], 'c:/users/me', 'C:\\Users\\me\\code'), right, 'where capitals do not count');
  for (const [os, root, beside] of [['linux x64', '/home/me/code', '/home/me/co'], ['linux x64', '/home/me/code', '/home/Me'], ['win32 x64', 'C:\\Users\\me\\code', 'C:\\Users\\me\\music']]) {
    assert.deepEqual(await warned(os, [root], beside), { said: [`home has the folder ${beside} on pc, which runs no session there: cwd ${beside} is outside the allowed roots`], asked: [`pc ${beside}`] });
  }
  // Without a computer's name: right on one is right, whatever the other says.
  const { domains: home } = DomainsFile.parse({ domains: [{ id: 'home', name: 'Home', folders: [{ path: '/home/me' }] }] });
  const two = [['pc', '/home/me/code'], ['laptop', '/srv']].map(([name, root]) => ({ id: name, name, os: 'linux x64', online: true, roots: [root] }) as NodeInfo);
  assert.deepEqual(await folderWarnings(home, two, ask), []);
});

test('a folder written as no computer of Fleet writes one is warned of, also while they are away', async () => {
  const computer = (name: string, os: string, online: boolean) => ({ id: `id-${name}`, name, os, online, roots: ['/code'] }) as NodeInfo;
  const { domains: wrong } = DomainsFile.parse({ domains: [
    { id: 'bakery', name: 'The bakery', folders: [{ path: '/c/code/bakery' }, { path: '/mnt/c/till', node: 'pc' }, { path: 'C:\\code\\shop' }] },
    { id: 'band', name: 'The band', folders: [{ path: 'D:\\band', node: 'laptop' }, { path: '/srv/band', node: 'gone' }] },
  ] });
  const ask: AskFolder = async (_nodeId, path) => ({ cwd: path });
  for (const online of [true, false]) {
    assert.deepEqual(await folderWarnings(wrong, [computer('pc', 'win32 x64', online)], ask), [
      'bakery has the folder /c/code/bakery, and every computer of Fleet writes its folders like C:\\code',
      'bakery has the folder /mnt/c/till, and pc writes its folders like C:\\code',
    ], `online: ${online}`);
    assert.deepEqual(await folderWarnings(wrong, [computer('laptop', 'darwin arm64', online)], ask), [
      'bakery has the folder C:\\code\\shop, and every computer of Fleet writes its folders like /home/me/code',
      'band has the folder D:\\band, and laptop writes its folders like /home/me/code',
    ], `online: ${online}`);
  }
  assert.deepEqual(await folderWarnings(wrong.slice(0, 1), [computer('pc', 'win32 x64', true), computer('laptop', 'linux x64', false)], ask),
    ['bakery has the folder /mnt/c/till, and pc writes its folders like C:\\code'], 'the one that may have it is only away');
});
