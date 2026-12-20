// Which versions of Claude Code may run sessions (O-3), and noticing that the program changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authStatus, claudeVersion, executableStamp, KNOWN_MAJORS, parseMajors, RECORDED_VERSIONS, versionIn, versionNote, versionRefusal } from './index.ts';

test('the version is read wherever `claude --version` says it; an answer that names none is no version', () => {
  assert.equal(versionIn('2.1.341 (Claude Code)\n'), '2.1.341');
  assert.equal(versionIn('Claude Code v3.0.0-beta.1\n'), '3.0.0-beta.1');
  assert.equal(versionIn('claude: command failed'), null);
  assert.equal(versionIn(''), null);
});

test('an unknown major version is refused with the way out; a new minor or patch of a known one only gets a note', () => {
  assert.deepEqual(KNOWN_MAJORS, [2]);
  for (const ok of [...RECORDED_VERSIONS, '2.1.353', '2.1.999', '2.9.0']) assert.equal(versionRefusal(ok), null, ok);
  assert.equal(versionNote(RECORDED_VERSIONS[0]), null);
  assert.match(versionNote('2.1.353')!, /2\.1\.353.*not recorded/);
  for (const no of ['3.0.0', '1.0.128', '20.1.0']) assert.match(versionRefusal(no)!, new RegExp(`^Claude Code ${no} is blocked: .*FLEET_CLAUDE_MAJORS=${no.split('.')[0]} `));
});

test('the owner accepts a major with FLEET_CLAUDE_MAJORS, that one only; a version that could not be read is not refused', () => {
  const { majors, bad } = parseMajors(' 3, x,4.1 ,');
  assert.deepEqual([majors, bad], [[3], ['x', '4.1']]);
  assert.deepEqual(parseMajors(undefined), { majors: [], bad: [] });
  assert.equal(versionRefusal('3.2.1', majors), null);
  assert.ok(versionRefusal('4.0.0', majors));
  assert.equal(versionRefusal(null), null);
  assert.equal(versionNote(null), null);
});

test('the stamp changes when the program is replaced, behind a link too, and is null without one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-stamp-'));
  try {
    const bin = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    assert.equal(executableStamp(bin), null);
    fs.writeFileSync(bin, 'two', { mode: 0o755 });
    const before = executableStamp(bin);
    assert.ok(before);
    assert.equal(executableStamp(bin), before, 'the same while nothing changes');
    fs.writeFileSync(`${bin}.new`, 'three', { mode: 0o755 });
    fs.renameSync(`${bin}.new`, bin);
    assert.notEqual(executableStamp(bin), before);
    if (process.platform === 'win32') return; // links need a privilege there
    const versions = ['2.1.1', '3.0.0'].map((v) => path.join(dir, v));
    for (const v of versions) fs.writeFileSync(v, 'same size', { mode: 0o755 });
    const link = path.join(dir, 'linked');
    fs.symlinkSync(versions[0], link);
    const first = executableStamp(link);
    fs.rmSync(link);
    fs.symlinkSync(versions[1], link);
    assert.notEqual(executableStamp(link), first, 'the native installer moves a link');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a program that cannot run right now (half an update) has no version and no login to tell; neither question throws', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-broken-'));
  try {
    const bin = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    fs.writeFileSync(bin, '', { mode: 0o755 });
    assert.equal(await claudeVersion(bin), null);
    assert.match((await authStatus(bin, dir)).error ?? '', /could not read/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
