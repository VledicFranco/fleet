// One folder at a time (A-14, ADR-021): a folder a computer takes too long to find keeps it from being asked more, and says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DomainsFile, type NodeInfo } from '@fleet/protocol';
import { oneFolderAtATime, type FolderAnswer } from './ask.ts';
import { folderWarnings } from './warnings.ts';

/** Computers that have every folder at once, but those on `\\nas`: those wait for `answer`. */
function computers() {
  const asked: string[] = [];
  const waiting: Array<(a: FolderAnswer) => void> = [];
  const ask = oneFolderAtATime((nodeId, path) => {
    asked.push(`${nodeId} ${path}`);
    return path.startsWith('\\\\nas') ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve({ cwd: path });
  }, 50);
  return { asked, ask, answer: (a: FolderAnswer) => waiting.shift()!(a) };
}

test('a computer still looking for a folder is asked about no other, in this report or the next, until it answers', async () => {
  const { asked, ask, answer } = computers();
  const first = ask('pc', '\\\\nas\\photos');
  const second = ask('pc', 'C:\\shop');
  assert.deepEqual(await ask('laptop', 'C:\\shop'), { cwd: 'C:\\shop' }, 'another computer is asked meanwhile');
  assert.deepEqual([await first, await second], [{ stillAt: '\\\\nas\\photos' }, { stillAt: '\\\\nas\\photos' }]);
  assert.deepEqual(await ask('pc', '\\\\nas\\photos'), { stillAt: '\\\\nas\\photos' }, 'nor about the same one again');
  assert.deepEqual(asked, ['pc \\\\nas\\photos', 'laptop C:\\shop']);
  const waited = ask('pc', 'C:\\shop');
  answer({ refused: 'cwd does not exist: \\\\nas\\photos' });
  assert.deepEqual(await waited, { cwd: 'C:\\shop' }, 'one that still waits for its turn gets it');
  const late = ask('pc', '\\\\nas\\music');
  answer(null);
  assert.equal(await late, null, 'a computer that cannot be asked any more has answered');
  assert.deepEqual(await ask('pc', 'C:\\shop'), { cwd: 'C:\\shop' });
});

test('a server that is off is one warning, and the folders on the computer\'s own disks are looked at before it', async () => {
  const { domains } = DomainsFile.parse({ domains: [
    { id: 'home', name: 'Home', folders: [{ path: '\\\\nas\\photos' }, { path: 'C:\\home' }] },
    { id: 'bakery', name: 'The bakery', folders: [{ path: '\\\\nas\\till' }, { path: 'C:\\shop', node: 'pc' }] },
  ] });
  const { asked, ask } = computers();
  const pc = [{ id: 'id-pc', name: 'pc', os: 'win32 x64', online: true } as NodeInfo];
  const said = ['pc did not say in time what the folder \\\\nas\\photos is (if it is on a server, is that on?), and was asked about no other after it'];
  assert.deepEqual(await folderWarnings(domains, pc, ask), said);
  assert.deepEqual(asked, ['id-pc C:\\home', 'id-pc C:\\shop', 'id-pc \\\\nas\\photos']);
  assert.deepEqual(await folderWarnings(domains, pc, ask), said, 'asked for again while it still looks');
  assert.equal(asked.length, 3);
});
