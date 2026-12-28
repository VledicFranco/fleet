// Claude's words on the page while a turn runs: each session's by itself, kept over a hub that goes and comes back, and gone once they are filed or the next prompt is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HubToBrowser } from '@fleet/protocol';
import { WordsChannel } from './words.ts';

test('only the session whose words came is told as changed; what comes again after a hub was away stands once; a filed one, the next prompt, and a session that is gone take theirs away', () => {
  const c = new WordsChannel();
  let news = 0;
  c.subscribe(() => { news++; });
  const says = (sessionId: string, id: string, from: number, text: string) => c.heard({ t: 'words', said: [{ sessionId, said: [{ id, at: '', from, text }] }] });
  const event = (sessionId: string, kind: string, data: object = {}) => c.heard({ t: 'event', event: { id: 1, at: '', kind, sessionId, data } } as unknown as HubToBrowser);
  const texts = (id: string) => c.of(id).map((w) => w.text);
  says('a', 'm', 0, 'One.');
  says('b', 'x', 0, 'Else.');
  const b = c.of('b');
  says('a', 'm', 4, ' Two.');
  assert.deepEqual([texts('a'), c.of('b') === b, news], [['One. Two.'], true, 3]);
  says('a', 'm', 0, 'One. Two.');
  assert.deepEqual([texts('a'), c.of('a').length], [['One. Two.'], 1], 'the hub is back and says it whole');
  const before = news;
  event('a', 'hook.Stop');
  event('a', 'hook.PreToolUse');
  assert.deepEqual([texts('a'), news], [['One. Two.'], before], 'its events say what stands: an answer has more here than in its event');
  says('a', 'n', 0, 'Three.');
  event('a', 'hook.MessageDisplay', { id: 'm' });
  assert.deepEqual(texts('a'), ['Three.']);
  event('a', 'hook.UserPromptSubmit');
  assert.deepEqual([texts('a'), texts('b')], [[], ['Else.']]);
  c.heard({ t: 'fleet', sessions: [{ id: 'a' }] } as unknown as HubToBrowser);
  assert.deepEqual(texts('b'), []);
  says('a', 'k', 0, 'Four.');
  c.clear();
  assert.deepEqual(texts('a'), []);
});
