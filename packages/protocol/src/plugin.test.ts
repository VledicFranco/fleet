// A line of a plugin's card, as the hub takes it from a plugin and tells it to the page: what a chat says of who wrote (H-22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CardItem } from './index.ts';

test('H-22 AC-2: a chat\'s line keeps that it is a message and that nobody is named in it, for the page counts who wrote by them; neither can be said false', () => {
  const line = { id: 'd1', title: 'A direct message', tone: 'quiet', message: true, unnamed: true };
  assert.deepEqual(CardItem.parse(line), line, 'the hub passes both on to the page');
  assert.deepEqual(CardItem.parse({ id: 'g1', title: 'Offsite', who: 'Ana', message: true }), { id: 'g1', title: 'Offsite', who: 'Ana', message: true });
  for (const wrong of [{ unnamed: false }, { message: false }, { unnamed: 'yes' }]) assert.equal(CardItem.safeParse({ ...line, ...wrong }).success, false, JSON.stringify(wrong));
});
