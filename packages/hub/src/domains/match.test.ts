// Which domain a folder is in, and what the hub warns of (A-14, ADR-021).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DomainsFile, type NodeInfo } from '@fleet/protocol';
import { domainOf } from './match.ts';
import { folderWarnings, nameWarnings, type AskFolder } from './warnings.ts';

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

test('a folder is asked of the connected computers: a link names the folder to write, a missing one is said once', async () => {
  const computer = (name: string, os = 'linux x64') => ({ id: `id-${name}`, name, os }) as NodeInfo;
  const asked: string[] = [];
  const answers: Record<string, Awaited<ReturnType<AskFolder>>> = {
    'id-desktop /home/me': { cwd: '/home/me' }, 'id-desktop /home/me/code/bakery': { cwd: '/mnt/disk/bakery' }, 'id-desktop /work': { refused: 'cwd does not exist: /work' },
    'id-mac /home/me': { cwd: '/Home/Me' }, 'id-mac /home/me/code/bakery': { refused: 'cwd does not exist: /home/me/code/bakery' },
    'id-pc C:\\Users\\me': { refused: 'cwd C:\\Users\\me is outside the allowed roots' },
  };
  const ask: AskFolder = async (nodeId, path) => { asked.push(`${nodeId} ${path}`); return answers[`${nodeId} ${path}`] ?? null; };
  assert.deepEqual(await folderWarnings(domains, [computer('desktop'), computer('mac', 'darwin arm64'), computer('pc', 'win32 x64')], ask), [
    'home has the folder C:\\Users\\me, and no computer connected now runs sessions there',
    'bakery has the folder /home/me/code/bakery, which on desktop is a link to /mnt/disk/bakery: write that one, or its sessions are in another domain',
    'bakery has the folder /work on desktop, which runs no session there: cwd does not exist: /work',
  ]);
  assert.ok(!asked.includes('id-pc /home/me') && !asked.some((a) => a.startsWith('id-mac /work')), 'only the computers it may be on');
  assert.deepEqual(await folderWarnings(domains, [computer('desktop')], async () => null), [], 'a computer that did not answer says nothing of a folder');
  assert.deepEqual(await folderWarnings(domains, [], ask), []);
});
