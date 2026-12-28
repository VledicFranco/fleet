// Which hub is sent Claude's words, and when all of them again: ADR-043.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HubToNode, NodeToHub } from '@fleet/protocol';
import { WordsLine } from './words.ts';

test('only a hub whose welcome says it shows them is sent any, and all there is again at each welcome; while it is away, it still counts as that one', () => {
  const sent: NodeToHub[] = [], again: string[] = [];
  let version: string | null = '2.1.358';
  const line = new WordsLine({ version: () => version, send: (m) => { sent.push(m); }, sessions: () => [{ id: 'a', words: { again: () => { again.push('a'); } } }, { id: 'b', words: null }] });
  const welcome = (words?: boolean) => line.heard({ t: 'welcome', hubVersion: '0', ...(words === undefined ? {} : { words }) } as HubToNode);
  assert.deepEqual([line.read(), line.told], [false, true]);
  welcome(true);
  line.heard({ t: 'term.sub', sessionId: 'a' });
  assert.deepEqual([line.read(), again], [true, ['a']]);
  welcome();
  assert.deepEqual([line.read(), again], [false, ['a']], 'a hub from before it');
  line.live({ id: 'a' }, [{ id: 'm', at: '', from: 0, text: 'x' }]);
  assert.deepEqual(sent, [{ t: 'words', sessionId: 'a', said: [{ id: 'm', at: '', from: 0, text: 'x' }] }]);
  version = '2.1.112';
  assert.equal(line.told, false);
});
