import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { suggestAccountName } from './AddAccount.tsx';

test('a new account gets a name not yet taken on that computer', () => {
  const acc = (name: string, nodeId = 'n1') => ({ id: name, name, nodeId }) as AccountInfo;
  const first = suggestAccountName([], 'n1');
  assert.ok(first.length > 0);
  const second = suggestAccountName([acc(first)], 'n1');
  assert.notEqual(second, first);
  assert.equal(suggestAccountName([acc(first, 'other')], 'n1'), first, 'names on another computer do not count');
});
