// Where the owner's keys go, look by look, over a screen the test sets: what each look read, and what was printed since.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import { OwnerKeys } from './keys.ts';
import { ECHO_MS } from './note.ts';
import { BOX, dialog } from './typed.testkit.ts';

const DIALOG = classifyScreen(dialog('Do you want to proceed?').replaceAll('\r\n', '\n')), FREE = classifyScreen(BOX.replaceAll('\r\n', '\n'));

/** Keys over a session where a prompt of Fleet's is on its way and a dialog stands, as last read. */
function session() {
  const s = { carries: true, screen: DIALOG, printed: 1, typed: [] as string[], dropped: [] as Array<[number, string]> };
  const keys: OwnerKeys = new OwnerKeys({
    carries: () => s.carries, screen: () => s.screen, printed: () => s.printed, boxFree: () => s.screen.box,
    type: (k) => { keys.typed(); s.typed.push(k); }, dropped: (n, why) => s.dropped.push([n, why]), lookAgain: () => {},
  });
  return {
    s, keys,
    /** A look that reads all the terminal printed. */
    look: () => { keys.look()(s.printed); keys.looked(); },
    /** A key of the owner's: into the terminal now, or held. */
    owner: (k: string) => { if (!keys.takes(k)) { keys.typed(); s.typed.push(k); } },
    /** Claude Code draws what a key did. */
    draws: (screen = s.screen) => { s.printed++; s.screen = screen; },
  };
}

test('a look that began after a key but read nothing it did is not current: the next key waits for one that did, and goes nowhere where the dialog closed', () => {
  const { s, look, owner, draws } = session();
  look();
  owner('1'); // the dialog as last read, by a look that read all it printed: the key goes in
  look(); // a look before Claude Code read the key: nothing printed since
  owner('x');
  assert.deepEqual(s.typed, ['1'], 'x waits: the dialog may be closing');
  draws(FREE); // what «1» did: the dialog gone, the box back
  look();
  assert.deepEqual([s.typed, s.dropped], [['1'], [[1, 'typed at a dialog that is not there any more']]]);
});

test('a key that draws nothing holds the next one back for the time an echo may take, never for good', () => {
  const { s, look, owner } = session();
  look();
  owner('x'); // a dialog ignores it: nothing is drawn
  owner('1');
  look();
  assert.deepEqual(s.typed, ['x']);
  const real = Date.now;
  Date.now = () => real() + ECHO_MS;
  try { look(); } finally { Date.now = real; }
  assert.deepEqual(s.typed, ['x', '1']);
});

test('keys held for the box go in as they came, one a look, each once a look read what the one before did: an Enter never in one chunk with the keys before it', () => {
  const { s, keys, look, owner, draws } = session();
  s.screen = FREE;
  for (const k of ['h', 'i', '\r']) owner(k);
  assert.deepEqual(s.typed, []);
  s.carries = false;
  keys.carried();
  look();
  assert.deepEqual(s.typed, ['h']);
  look(); // nothing drawn since «h»
  assert.deepEqual(s.typed, ['h']);
  draws();
  look();
  draws();
  look();
  assert.deepEqual(s.typed, ['h', 'i', '\r']);
});
