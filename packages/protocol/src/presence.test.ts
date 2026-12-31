// The file of what a computer is used for and the message about it (E-11): what each takes, and when two spellings are one program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NodeToHub, PRESENCE_LIMITS, PresenceFile, programKey, readChecked } from './index.ts';

const problems = (file: unknown) => { const got = readChecked(JSON.stringify(file, null, 1), PresenceFile); return 'problems' in got ? got.problems.map((p) => `${p.line}: ${p.plain}`) : []; };

test('E-11 AC-6: a file names programs by their file alone and a threshold in whole MB, both may be left out, and a mistake is said without what was written', () => {
  assert.deepEqual(readChecked('{"programs": [" game.exe "], "freeMemoryMb": 3000}', PresenceFile), { value: { programs: ['game.exe'], freeMemoryMb: 3000 } });
  assert.deepEqual(readChecked('{}', PresenceFile), { value: { programs: [] } });
  const alone = "a program is written by its file's name alone, such as game.exe, without its folder";
  assert.deepEqual(problems({ programs: ['fine.exe', 'C:\\SECRET\\game.exe', '/opt/SECRET', 'SECRET\nx'] }), [`4: programs[1]: ${alone}`, `5: programs[2]: ${alone}`, `6: programs[3]: ${alone}`]);
  for (const wrong of [{ program: ['SECRET'] }, { programs: 'SECRET' }, { programs: [''] }, { programs: ['SECRET'.repeat(20)] }, { programs: Array.from({ length: PRESENCE_LIMITS.programs + 1 }, (_, i) => `SECRET-${i}`) }, { freeMemoryMb: 0 }, { freeMemoryMb: 1.5 }, { freeMemoryMb: 'SECRET' }, { freeMemoryMb: 1_000_001 }, 'SECRET', null]) {
    const said = problems(wrong);
    assert.ok(said.length > 0, JSON.stringify(wrong));
    assert.doesNotMatch(said.join(), /SECRET/);
  }
});

test('E-11 AC-1: a program is the same one in small and large letters, with and without .exe, and with an accent written in two ways', () => {
  for (const [a, b] of [['Game.EXE', 'game'], ['caf\u00e9.exe', 'CAFE\u0301']]) assert.equal(programKey(a), programKey(b), a);
  assert.notEqual(programKey('game.exe.old'), programKey('game'));
  assert.notEqual(programKey('gamexe'), programKey('gam'));
});

test('E-11: the message is one a hub takes from a node, whole or while memory is not known yet, and none with a name that is no program\'s or a time that is none', () => {
  const at = '2030-01-01T12:00:00.000Z', m = { t: 'presence', at, watching: true, programs: [{ name: 'game.exe', since: at }], freeMb: 2210, low: { since: at, belowMb: 3000 } };
  assert.deepEqual(NodeToHub.parse(m), m);
  const { low: _, ...unknown } = m;
  assert.equal('low' in NodeToHub.parse(unknown), false, 'left out is not the same as null');
  assert.deepEqual(NodeToHub.parse({ ...m, low: null, mistake: { line: null }, later: 1 }), { ...m, low: null, mistake: { line: null } });
  const times = `${at.slice(0, -1)}${'0'.repeat(100)}Z`;
  for (const wrong of [{ programs: [{ name: '/opt/game', since: at }] }, { programs: [{ name: 'game', since: 'today' }] }, { at: times }, { freeMb: -1 }, { mistake: { line: 'the third' } }]) assert.equal(NodeToHub.safeParse({ ...m, ...wrong }).success, false, JSON.stringify(wrong));
});
