import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Domain, DomainsFile, folderKey, HUB_EXIT_REFUSED, SessionInfo } from './index.ts';

const bakery = { id: 'bakery', name: 'The bakery', folders: [{ path: '/home/me/code/bakery' }, { path: 'D:\\work\\bakery', node: 'desktop' }], accounts: ['team'], secrets: ['bakery-shop'], tools: ['github'], channels: ['bakery-chat'] };
const home = { id: 'home', name: 'Home', folders: [{ path: '/home/me' }], accounts: ['mine', 'team'], secrets: [], tools: [], channels: [] };

/** Where each problem is and what it says; none: the file is taken. */
const problems = (domains: unknown, more: object = {}) => (DomainsFile.safeParse({ domains, ...more }).error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`);
/** Two domains with one folder each. */
const two = (a: object, b: object) => problems([{ id: 'a', name: 'A', folders: [a] }, { id: 'b', name: 'B', folders: [b] }]);

test('a file with made-up domains reads as it is written, and a list left out is an empty one', () => {
  assert.deepEqual(DomainsFile.parse({ domains: [bakery, home] }), { domains: [bakery, home] });
  assert.deepEqual(Domain.parse({ id: 'money', name: 'Money' }), { id: 'money', name: 'Money', folders: [], accounts: [], secrets: [], tools: [], channels: [] });
  assert.deepEqual(DomainsFile.parse({ domains: [] }), { domains: [] });
});

test('a domain says what it is: an id that stays, a name to show, and no key Fleet does not know', () => {
  for (const id of ['Bakery', '1st', 'the bakery', '', 'x'.repeat(33)]) assert.match(problems([{ id, name: 'X' }]).join(), /^domains\.0\.id: an id has only/, id);
  assert.match(problems([{ id: 'default', name: 'X' }]).join(), /^domains\.0\.id: default is what no domain has/);
  assert.deepEqual(problems([{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }]), ['domains.1.id: another domain already has the id a']);
  assert.match(problems([{ id: 'a', name: ' ' }]).join(), /^domains\.0\.name: /);
  assert.match(problems([{ id: 'a', name: 'A', secrts: ['x'] }]).join(), /^domains\.0: .*'secrts'/);
  assert.match(problems([], { domain: [] }).join(), /'domain'/);
  assert.match(two({ path: '/srv/x', nod: 'laptop' }, { path: '/srv/y' }).join(), /^domains\.0\.folders\.0: .*'nod'/, 'taken, the folder would be the domain\'s on every computer');
  assert.match(problems(undefined).join(), /^domains: /);
});

test('a folder is a full path to the folder itself', () => {
  const said = (path: string) => two({ path }, { path: '/elsewhere' }).join();
  for (const ok of ['/', '/home/me/code', 'C:\\', 'c:/code', '\\\\server\\share', '/home/me/..hidden/a.b']) assert.equal(said(ok), '', ok);
  for (const path of ['code', '~/code', '$HOME/code', '%USERPROFILE%\\code', 'C:code', '']) assert.match(said(path), /^domains\.0\.folders\.0\.path: a folder is a full path/, path);
  for (const path of ['/home/me/../other', 'C:\\code\\.\\x']) assert.match(said(path), /without \. or \.\./, path);
  assert.match(said('/home/me/code/*'), /without \*/);
  for (const path of ['//nas/work', '//home/me']) assert.equal(said(path), 'domains.0.folders.0.path: a folder starts with one /; one on a server is "\\\\\\\\server\\\\share" in JSON', path);
  assert.equal(said(JSON.parse('"\\\\\\\\server\\\\share"') as string), '', 'as it says to write it');
  for (const path of [JSON.parse('"D:\\bakery"'), JSON.parse('"C:/code\\new"')] as string[]) assert.match(said(path), /^domains\.0\.folders\.0\.path: a folder has no control characters: in JSON each \\ of a path is written \\\\/, JSON.stringify(path));
});

test('one folder in two domains is refused, however it is written; one inside another domain\'s is not', () => {
  const taken = ['domains.1.folders.0.path: the domain a already has this folder'];
  assert.deepEqual(two({ path: '/srv/x' }, { path: '/srv/x' }), taken);
  assert.deepEqual(two({ path: '/srv/x' }, { path: '/srv//X/' }), taken, 'on macOS these are one folder');
  assert.deepEqual(two({ path: 'C:\\code\\x' }, { path: 'c:/Code/x/' }), taken);
  assert.deepEqual(two({ path: '/srv/x' }, { path: '/srv/x', node: 'laptop' }), taken, 'on the laptop it is both\'s');
  assert.deepEqual(two({ path: '/srv/x', node: 'laptop' }, { path: '/srv/x', node: 'laptop' }), taken);
  assert.deepEqual(two({ path: '/srv/x', node: 'desktop' }, { path: '/srv/x', node: 'laptop' }), []);
  assert.deepEqual(two({ path: '/srv' }, { path: '/srv/x' }), []);
  assert.deepEqual(problems([{ id: 'a', name: 'A', folders: [{ path: '/srv/x' }, { path: '/srv/x', node: 'laptop' }] }]), [], 'twice in its own domain changes nothing');
});

test('two paths of one folder have one key, and a folder\'s key with a / starts those of what is inside it', () => {
  assert.equal(folderKey('C:\\Code\\App\\', true), folderKey('c:/code/app', true));
  assert.equal(folderKey('\\\\Server\\Share\\x', true), '//server/share/x');
  assert.notEqual(folderKey('/srv/App', false), folderKey('/srv/app', false), 'Linux tells them apart');
  assert.equal(folderKey('/srv/caf\u00e9', false), folderKey('/srv/cafe\u0301', false), 'one accent, written in two ways');
  assert.equal(folderKey('/srv/a\\b', false), '/srv/a\\b', 'outside Windows a \\ is part of a name, not a step into a folder');
  const inside = (child: string, parent: string) => `${folderKey(child, false)}/`.startsWith(`${folderKey(parent, false)}/`);
  assert.deepEqual([inside('/srv/x', '/'), inside('/srv/x', '/srv'), inside('/srv', '/srv'), inside('/srv-2', '/srv'), inside('D:\\x', 'D:\\')], [true, true, true, false, true]);
});

test('a session reads with a domain, without one (an older hub\'s), and with one no file of today would take', () => {
  const s = { id: 's', nodeId: 'n', accountId: 'a', name: 'w', cwd: '/w', role: 'worker', state: 'idle', createdAt: 't', updatedAt: 't', cols: 80, rows: 24, autoRotate: false, grant: 'observe' };
  assert.equal(SessionInfo.parse(s).domain, undefined);
  for (const domain of ['bakery', 'An id of a later release']) assert.equal(SessionInfo.parse({ ...s, domain }).domain, domain);
});

test('the hub\'s exit code for its keeper keeps its number: a keeper reads it from hubs of other commits', () => {
  assert.equal(HUB_EXIT_REFUSED, 2);
});
