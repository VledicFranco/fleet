// What is news of a computer (E-11), pure: each difference once and in words of its own, and nothing where nothing differs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NewOutsideEvent, PresenceMessage } from '@fleet/protocol';
import { changes, originOf, problemOf, readTold, type Told } from './rules.ts';

const at = (s: number) => new Date(Date.parse('2030-01-01T12:00:00Z') + s * 1000).toISOString();
const runs = (...programs: Array<[string, number]>) => programs.map(([name, s]) => ({ name, since: at(s) }));
const says = (m: Partial<PresenceMessage>): PresenceMessage => PresenceMessage.parse({ t: 'presence', at: at(100), watching: true, programs: [], freeMb: 9000, ...m });
const told = (t: Partial<Told> = {}): Told => ({ programs: [], ...t });
const said = (was: Told, m: PresenceMessage) => changes(was, m, 'desk').map((c) => c.event.summary);
const short = { since: at(50), belowMb: 3000 };

test('E-11 AC-1: a program that was not told is a start at the time it was first seen, one that is missing is a stop, and each names the program and the computer', () => {
  const [start, ...none] = changes(told(), says({ programs: runs(['game.exe', 40]) }), 'desk');
  assert.deepEqual(none, []);
  assert.deepEqual(NewOutsideEvent.parse(start.event), {
    kind: 'program.started', key: `started:game.exe:${at(40)}`, at: at(40), summary: 'game.exe started on desk', payload: { computer: 'desk', program: 'game.exe', since: at(40) },
  });
  assert.deepEqual(start.told, { programs: runs(['game.exe', 40]) });
  const [stop] = changes(start.told, says({}), 'desk');
  assert.deepEqual(NewOutsideEvent.parse(stop.event), {
    kind: 'program.stopped', key: `stopped:game.exe:${at(40)}`, at: at(100), summary: 'game.exe stopped on desk, or is no longer on its list', payload: { computer: 'desk', program: 'game.exe', since: at(40) },
  });
  assert.deepEqual(stop.told, { programs: [] });
});

test('E-11 AC-1: what is over comes before what began, and what is told grows one by one, so that a door that shuts in between loses none', () => {
  const was = told({ programs: runs(['game.exe', 1], ['notes', 2]) });
  const all = changes(was, says({ programs: runs(['notes', 2], ['video-call', 3], ['editor', 4]) }), 'desk');
  assert.deepEqual(all.map((c) => [c.event.kind, c.told.programs.map((p) => p.name).join()]), [['program.stopped', 'notes'], ['program.started', 'notes,video-call'], ['program.started', 'notes,video-call,editor']]);
  assert.deepEqual(was.programs.length, 2, 'what was told is not changed in place');
});

test('E-11 AC-5: the same again is no news, nor is a program under another spelling, or counted from later by a node that started anew: it keeps the start it was told with', () => {
  const was = told({ programs: runs(['game.exe', 1]), low: short });
  assert.deepEqual(said(was, says({ programs: runs(['game.exe', 1]), low: short, freeMb: 1000 })), []);
  assert.deepEqual(said(was, says({ programs: runs(['Game', 90]), low: { since: at(90), belowMb: 3000 }, freeMb: 1000 })), []);
  const [stop] = changes(was, says({ low: short }), 'desk');
  assert.equal(stop.event.key, `stopped:game.exe:${at(1)}`);
});

test('E-11 AC-3: memory that runs short, and that is enough again, is told with the threshold and what is free, in words that fit the figures', () => {
  const [low] = changes(told({ low: null }), says({ low: short, freeMb: 2210 }), 'desk');
  assert.deepEqual(NewOutsideEvent.parse(low.event), {
    kind: 'memory.low', key: `low:${at(50)}`, at: at(50), summary: 'Free memory on desk is under 3000 MB: 2210 MB left', payload: { computer: 'desk', freeMb: 2210, belowMb: 3000, since: at(50) },
  });
  assert.deepEqual(low.told.low, short);
  const [enough] = changes(low.told, says({ low: null, freeMb: 6400 }), 'desk');
  assert.deepEqual(NewOutsideEvent.parse(enough.event), {
    kind: 'memory.enough', key: `enough:${at(50)}`, at: at(100), summary: 'Free memory on desk is over 3000 MB again: 6400 MB left', payload: { computer: 'desk', freeMb: 6400, belowMb: 3000, since: at(50) },
  });
  assert.equal(enough.told.low, null);
  // Told late, or ended by a threshold that was taken out or lowered: never «under 3000 MB: 3200 MB left».
  assert.deepEqual(said(told(), says({ low: short, freeMb: 3200 })), ['Free memory on desk fell under 3000 MB and is not well over it yet: 3200 MB left']);
  assert.deepEqual(said(told({ low: short }), says({ low: null, freeMb: 2500 })), ['Free memory on desk is not watched for 3000 MB any more: 2500 MB left']);
});

test('E-11 AC-5: a computer that does not know yet how its memory stands leaves what was told of it; one that is watched no more ends all of it', () => {
  const was = told({ programs: runs(['game.exe', 1]), low: short });
  assert.deepEqual(said(was, says({ programs: runs(['game.exe', 1]), freeMb: 9000 })), []);
  const ends = changes(was, says({ watching: false, low: null }), 'desk');
  assert.deepEqual(ends.map((c) => c.event.summary), ['game.exe is no longer watched on desk', 'Free memory on desk is over 3000 MB again: 9000 MB left']);
  assert.deepEqual(ends.at(-1)!.told, { programs: [], low: null });
});

test('E-11: a computer\'s events come from its name where that can be an origin and no other computer has it, as a name or as its id, else from its id', () => {
  const all = [{ id: 'n1', name: 'desk' }, { id: 'n2', name: 'attic' }, { id: 'n3', name: 'attic' }, { id: 'n4', name: 'the living room' }, { id: 'n5', name: 'n1' }];
  assert.deepEqual(all.map((n) => originOf(n, all)), ['desk', 'n2', 'n3', 'n4', 'n5']);
  assert.equal(originOf({ id: 'n1', name: 'n1' }, [{ id: 'n1', name: 'n1' }]), 'n1');
});

test('E-11 AC-6: why a computer brings nothing is said by the hub: a line number is all that is its node\'s, and what is kept is read back only as what it is', () => {
  assert.equal(problemOf(told({ mistake: { line: 3 } }), true), "presence.json on that computer has a mistake on line 3: its node's log says what");
  assert.equal(problemOf(told({ mistake: { line: null } }), false), "presence.json on that computer cannot be read: its node's log says why");
  assert.equal(problemOf(told(), false), 'its computer is offline');
  assert.equal(problemOf(told(), true), undefined);
  assert.deepEqual(readTold({ programs: runs(['game.exe', 1]), low: null, later: 1 }), { programs: runs(['game.exe', 1]), low: null });
  assert.throws(() => readTold({ programs: 'game.exe' }));
});
