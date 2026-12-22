// The kinds of a node's refusal for want of memory. That each refusal a node writes has its kind is tested where they are written
// (packages/node/src/resources/rules.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEFT_OVER, ROOM_OPENS, roomKind } from './browser.ts';

test('O-12 AC-2: a refusal for want of memory is known by its opening alone, as nodes in use write it; any other text is none', () => {
  // Fixed: nodes of other releases and tasks already waiting say these.
  assert.deepEqual(ROOM_OPENS, { reached: 'node memory cap reached', held: 'node memory cap held', unreadable: 'node memory cap unreadable', unmeasured: 'node memory cap not measurable' });
  assert.deepEqual(['reached', 'held', 'unreadable', 'not measurable'].map((w) => roomKind(`node memory cap ${w}: held: reached: x`)), ['reached', 'held', 'unreadable', 'unmeasured']);
  assert.equal(roomKind(`${ROOM_OPENS.reached}: ${LEFT_OVER}its sessions take 6 MB`), 'reached');
  assert.deepEqual(['node session cap reached (8)', 'node memory cap of tomorrow: x', 'a node memory cap held: x', ''].map(roomKind), [null, null, null, null]);
});
