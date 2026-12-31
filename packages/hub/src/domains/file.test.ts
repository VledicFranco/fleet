// The domains file as the hub reads it (A-14, ADR-021): what it takes, and every mistake refused with its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainsRefused, loadDomains } from './file.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-domains-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** What the hub says of a file with this text, without the file's name: `<line>: <what>` for each problem; none: it is taken. */
function problems(text: string | Buffer): string[] {
  const file = path.join(dir, 'domains.json');
  fs.writeFileSync(file, text);
  try { loadDomains(undefined, dir); return []; } catch (e) {
    assert.ok(e instanceof DomainsRefused, String(e));
    for (const p of e.problems) assert.ok(p.startsWith(`${file}:`), p);
    return e.problems.map((p) => p.slice(file.length + 1));
  }
}

test('A-14 AC-1, AC-5: domains.example.json, with made-up domains, is a file the hub takes, every list of it loaded', () => {
  const example = fileURLToPath(new URL('../../domains.example.json', import.meta.url));
  const { file, domains } = loadDomains(example, dir);
  assert.equal(file, example);
  assert.deepEqual(domains.map((d) => d.id), ['bakery', 'band', 'home']);
  assert.deepEqual(domains[0], {
    id: 'bakery', name: 'The bakery', folders: [{ path: '/home/me/code/bakery' }, { path: 'D:\\work\\bakery', node: 'desktop' }],
    accounts: ['team'], secrets: ['bakery-shop'], tools: ['github'], channels: ['bakery-chat'],
  });
  assert.deepEqual(domains[1].secrets, [], 'a list left out is empty');
});

test('V-17 AC-3: a domain may set how many whole days its workstreams stay quiet, 1 to 90; anything else is refused with its line, and left out it is not there', () => {
  const { domains } = loadDomains(fileURLToPath(new URL('../../domains.example.json', import.meta.url)), dir);
  assert.deepEqual(domains.map((d) => [d.id, d.quietDays]), [['bakery', undefined], ['band', 7], ['home', undefined]]);
  const says = (quietDays: string) => problems(`{"domains": [\n  {"id": "a", "name": "A",\n   "quietDays": ${quietDays}}]}`);
  for (const days of ['1', '90']) assert.deepEqual(says(days), [], days);
  for (const days of ['0', '91', '1.5', '-3']) assert.deepEqual(says(days), ['3: domains[0].quietDays: whole days, 1 to 90'], days);
  assert.deepEqual(says('"7"'), ['3: domains[0].quietDays: Expected number, received string']);
});

test('no file at the default place is no domains; one the owner named must be there', () => {
  const empty = fs.mkdtempSync(path.join(dir, 'none-'));
  assert.deepEqual(loadDomains(undefined, empty), { file: null, domains: [] });
  assert.deepEqual(loadDomains('', empty), { file: null, domains: [] }, 'an empty variable (a line FLEET_DOMAINS= in .env) is an unset one');
  assert.throws(() => loadDomains(path.join(empty, 'mine.json'), empty), /mine\.json: FLEET_DOMAINS names this file, and it is not there/);
  fs.mkdirSync(path.join(empty, 'domains.json'));
  assert.throws(() => loadDomains(undefined, empty), DomainsRefused, 'something there that cannot be read is not «no file»');
});

test('text that is not JSON is refused with the line it goes wrong on', () => {
  const cases: Array<[string, string, RegExp]> = [
    ['a comma missing', '{\n "domains": [\n  {"id": "a" "name": "A"}]}', /^3: a , or a } is missing$/],
    ['a comma missing at the end of a line', '{\n "domains": []\n "more": 1\n}', /^3: a , or a } is missing$/],
    ['a comma too many', '{"domains": [\n  {"id": "a", "name": "A"},\n]}', /^3: a value is missing \(a text goes in quotes; no comments, no , before a \] or }\)$/],
    ['a comment', '{\n  // my jobs\n  "domains": []\n}', /^2: a key in quotes is missing$/],
    ['a word without quotes', '{"domains": [\n  {"id": bakery}]}', /^2: a value is missing/],
    ['a number no JSON has', '{"domains":\n 01}', /^2: a , or a } is missing$/],
    ['quotes left open', '{"domains": [\n  {"id": "a,\n   "name": "A"}]}', /^2: a text in quotes is not closed on its line$/],
    ['a Windows path as it is typed', '{"domains": [\n  {"id": "a", "name": "A", "folders": [\n  {"path": "C:\\code"}]}]}', /^3: a \\ inside quotes is written \\\\$/],
    ['a Windows path that ends in \\', '{"domains": [\n  {"folders": [\n  {"path": "C:/code\\"}]}]}', /^3: a text in quotes is not closed on its line \(a \\ before its last " is written \\\\\)$/],
    ['a tab inside quotes', '{"domains": [\n  {"id": "a\tb"}]}', /^2: a tab inside quotes is written \\t$/],
    ['cut short', '{"domains": [\n  {"id": "a",\n\n\n', /^2: the file ends here, and a key in quotes is missing$/],
    ['empty', '', /^1: the file ends here, and a value is missing/],
    ['two texts', '{"domains": []}\n{"domains": []}', /^2: something follows the end of the JSON$/],
  ];
  for (const [what, text, said] of cases) {
    const p = problems(text);
    assert.equal(p.length, 1, `${what}: ${p.join(' | ')}`);
    assert.match(p[0], said, what);
  }
});

test('every mistake of a file that reads is said at once, each with its line', () => {
  assert.deepEqual(problems(`{
  "domains": [
    {
      "id": "bakery",
      "name": "The bakery",
      "secrts": ["bakery-shop"],
      "folders": [
        { "path": "/srv/shop" },
        { "path": "~/code" }
      ]
    },
    { "id": "home", "name": "Home",
      "folders": [
        { "path": "/srv/Shop/",
          "node": "laptop" }
      ],
      "accounts": "mine" },
    { "name": "Nobody" },
    { "id": "band", "name": "One",
      "name": "Two" }
  ],
  "domain": []
}`), [
    '6: domains[0].secrts: Fleet knows no such key here',
    '9: domains[0].folders[1].path: a folder is a full path, such as /home/me/code or C:\\code, without ~ or variables',
    '17: domains[1].accounts: Expected array, received string',
    '18: domains[2].id: Required',
    '20: name is written twice',
    '22: domain: Fleet knows no such key here',
  ]);
});

test('A-14 AC-4: a folder in two domains is refused where the second one lists it', () => {
  assert.deepEqual(problems(`{ "domains": [
    { "id": "bakery", "name": "The bakery", "folders": [{ "path": "/srv/shop" }] },
    { "id": "home", "name": "Home", "folders": [
      { "path": "/srv" },
      { "path": "/srv/Shop/", "node": "laptop" }] }
  ] }`), ['5: domains[1].folders[1].path: the domain bakery already has this folder']);
  assert.deepEqual(problems('{"domains": [{"id": "a", "name": "A", "folders": [{"path": "/srv"}]}, {"id": "b", "name": "B", "folders": [{"path": "/srv/b"}]}]}'), [], 'one inside another is not');
});

test('a file saved by a Windows editor reads as any other; one not in UTF-8 is refused, not misread', () => {
  const text = '{"domains": [\r\n  {"id": "a", "name": "Café"},\r\n  {"id": "b"}\r\n]}\r\n';
  assert.deepEqual(problems(`\uFEFF${text}`), ['3: domains[1].name: Required']);
  assert.deepEqual(problems(Buffer.from(text, 'latin1')), ['2: this is not UTF-8 text: save the file as UTF-8']);
  assert.deepEqual(problems(Buffer.from(`\uFEFF${text}`, 'utf16le')), ['1: this is not UTF-8 text: save the file as UTF-8']);
});
