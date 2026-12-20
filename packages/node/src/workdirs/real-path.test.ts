// A path's one spelling (A-14, ADR-021), on stand-in disks: what Windows says of a mapped drive, and what a container sees
// of a folder mounted from Windows or macOS, where the system repeats whatever capitals it was asked by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realPath, realPathAsync, type Disk, type PatientDisk } from './real-path.ts';

/** The answer both ways of asking give: at once and later. */
async function spelled(p: string, disk: Disk): Promise<string> {
  const later = (ask: (p: string) => string) => async (x: string) => ask(x);
  const patient: PatientDisk = { native: later(disk.native), walk: later(disk.walk), list: async (d) => disk.list(d), id: later(disk.id) };
  const now = realPath(p, disk);
  assert.equal(await realPathAsync(p, patient), now, `${p}, asked later`);
  return now;
}
const from = (answers: Record<string, string>) => (p: string) => { if (!(p in answers)) throw new Error(`ENOENT: ${p}`); return answers[p]; };
const no = (p: string) => { throw new Error(`nothing asks this of ${p}`); };

test('on Windows a path has the system\'s spelling, but on a mapped drive it keeps the drive, since cmd.exe runs in no server\'s path', async () => {
  const native = from({
    'C:\\': 'C:\\', 'C:\\BAKERY~1': 'C:\\Bakery', 'C:\\photos': '\\\\nas\\photos',
    'Z:\\': '\\\\server\\share\\', 'Z:\\work': '\\\\server\\share\\work', 'Z:\\link': '\\\\server\\share\\work', 'Z:\\BAKERY~1\\site': '\\\\server\\share\\bakery-long-folder\\site',
    'Z:\\far': '\\\\server\\shared\\far', 'Y:\\': '\\\\server\\share\\deep', 'Y:\\till': '\\\\server\\share\\deep\\till', '\\\\SERVER\\share': '\\\\server\\share',
  });
  const walk = from({ 'C:\\photos': '\\\\nas\\photos', 'Z:\\far': '\\\\server\\shared\\far', 'R:\\work': 'R:\\work' });
  const cases: Array<[why: string, given: string, spelled: string]> = [
    ['a short name', 'C:\\BAKERY~1', 'C:\\Bakery'],
    ['a mapped drive', 'Z:\\work', 'Z:\\work'],
    ['the drive itself', 'Z:\\', 'Z:\\'],
    ['a link on a mapped drive', 'Z:\\link', 'Z:\\work'],
    ['a short name on a mapped drive', 'Z:\\BAKERY~1\\site', 'Z:\\bakery-long-folder\\site'],
    ['a drive mapped to a folder of the share', 'Y:\\till', 'Y:\\till'],
    ['a link from a mapped drive to another share', 'Z:\\far', '\\\\server\\shared\\far'],
    ['a link from a disk to a server', 'C:\\photos', '\\\\nas\\photos'],
    ['a server\'s path, given as one', '\\\\SERVER\\share', '\\\\server\\share'],
    ['a drive the system has no word for', 'R:\\work', 'R:\\work'],
  ];
  for (const [why, given, expected] of cases) assert.equal(await spelled(given, { native, walk, list: no, id: no }), expected, why);
});

test('elsewhere each name is the one its folder lists: a folder mounted from Windows or macOS has one spelling, however it is asked for', async () => {
  // `/work` answers as Windows does. `BAKERY~2` is the short name of bakery-long-folder.
  const listed: Record<string, string[]> = {
    '/': ['srv', 'work'], '/srv': ['App', 'app', 'link'], '/srv/App': [], '/srv/app': [],
    '/work': ['bakery', 'bakery-long-folder', 'N\u0303andu\u0301'], '/work/bakery': ['Site'], '/work/bakery-long-folder': ['site'],
  };
  const links: Record<string, string> = { '/srv/link': '/work/BAKERY/site' };
  const short: Record<string, string> = { 'bakery~2': 'bakery-long-folder' };
  const onWork = (name: string) => { const n = name.normalize('NFC').toLowerCase(); return (short[n] ?? n); };
  const id = (p: string) => {
    const key = p.startsWith('/work/') ? p.split('/').map(onWork).join('/') : p;
    const known = Object.entries(listed).flatMap(([d, names]) => names.map((n) => path.posix.join(d, n))).some((x) => (x.startsWith('/work/') ? x.split('/').map(onWork).join('/') : x) === key);
    if (!known) throw new Error(`ENOENT: ${p}`);
    return key;
  };
  const disk: Disk = {
    native: (p) => { const real = links[p] ?? p; if (real !== '/') id(real); return real; },
    walk: no,
    list: (d) => { if (!(d in listed)) throw new Error(`EACCES: ${d}`); return listed[d]; },
    id,
  };
  const cases: Array<[why: string, given: string, spelled: string]> = [
    ['as it is listed', '/work/bakery/Site', '/work/bakery/Site'],
    ['other capitals, in every part', '/work/Bakery/site', '/work/bakery/Site'],
    ['a short name', '/work/BAKERY~2/Site', '/work/bakery-long-folder/site'],
    ['accents in the other form', '/work/\u00d1AND\u00da', '/work/N\u0303andu\u0301'],
    ['a link whose own text has other capitals', '/srv/link', '/work/bakery/Site'],
    ['two folders that only their capitals tell apart', '/srv/App', '/srv/App'],
    ['and the other one', '/srv/app', '/srv/app'],
    ['the root', '/', '/'],
  ];
  for (const [why, given, expected] of cases) assert.equal(await spelled(given, disk), expected, why);

  const unlisted: Disk = { ...disk, native: (p) => p, id: (p) => p };
  assert.equal(await spelled('/work/Bakery', unlisted), '/work/Bakery', 'a name its folder does not list is another\'s only when both are the same folder');
  assert.equal(await spelled('/srv/app/Closed/x', { ...disk, native: (p) => p, list: (d) => { if (d.endsWith('Closed')) throw new Error('EACCES'); return disk.list(d).concat('Closed'); } }), '/srv/app/Closed/x', 'one that cannot be listed keeps its names');
});

test('a path with nothing there has no spelling', async () => {
  const none = path.join(os.tmpdir(), `fleet-none-${process.pid}`);
  assert.equal(fs.existsSync(none), false);
  assert.throws(() => realPath(none), { code: 'ENOENT' });
  await assert.rejects(realPathAsync(none), { code: 'ENOENT' });
});
