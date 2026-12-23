import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DropLog, DROPLOG_MOST } from './droplog.ts';

const Message = z.discriminatedUnion('t', [
  z.object({ t: z.literal('session'), session: z.object({ id: z.string(), state: z.enum(['idle', 'busy']) }) }),
  z.object({ t: z.literal('inventory'), sessions: z.array(z.object({ id: z.string(), state: z.enum(['idle', 'busy']) })) }),
]);
function receiver() {
  const lines: string[] = [];
  const log = new DropLog((line) => lines.push(line));
  const hear = (from: string, raw: unknown) => { const r = Message.safeParse(raw); if (!r.success) log.unread(from, raw, r.error); };
  return { lines, log, hear };
}

test('a message that cannot be read is told by its sender, its kind and its fields, once each, never by what stood in it', () => {
  const { lines, log, hear } = receiver();
  for (let k = 0; k < 3; k++) hear('the hub', { t: 'session', session: { id: 's', state: `secret-${k}` } });
  hear('the hub', { t: 'session', session: { state: 'secret' } }); // its state was told of, its id was not
  hear('the hub', { t: 'inventory', sessions: [{ id: 'a', state: 'idle' }, { id: 'b', state: 'secret' }, { id: 'c', state: 'secret' }] });
  hear('a page', { t: 'session', session: { id: 's', state: 'secret' } });
  assert.deepEqual(lines, [
    'the hub sent what this version cannot read, so it is left out: session (session.state)',
    'the hub sent what this version cannot read, so it is left out: session (session.id)',
    'the hub sent what this version cannot read, so it is left out: inventory (sessions[].state)',
    'a page sent what this version cannot read, so it is left out: session (session.state)',
  ]);
  log.unread('the hub', undefined, null);
  log.unread('the hub', undefined, null);
  assert.deepEqual(lines.slice(4), ['the hub sent what this version cannot read, so it is left out: something that is not JSON']);
});

test('a kind of another version is named; words in the place of a kind or a field are not repeated', () => {
  const { lines, log, hear } = receiver();
  hear('the hub', { t: 'health?' });
  hear('the hub', { t: 'my password is\nhunter2' });
  for (const raw of [null, 'text', { session: 1 }]) hear('the hub', raw);
  const r = z.object({ t: z.string(), data: z.record(z.number()) }).safeParse({ t: 'x', data: { 'hunter2 is it': 'no' } });
  log.unread('the hub', { t: 'x' }, r.error!);
  assert.deepEqual(lines, [
    'the hub sent what this version cannot read, so it is left out: health? (a kind it does not know)',
    'the hub sent what this version cannot read, so it is left out: a message of no kind Fleet has (a kind it does not know)',
    'the hub sent what this version cannot read, so it is left out: a message of no kind Fleet has',
    'the hub sent what this version cannot read, so it is left out: x (data.?)',
  ]);
});

test('a sender that makes up kinds fills no log: past a limit one line says that no more is said', () => {
  const { lines, hear } = receiver();
  for (let k = 0; k < DROPLOG_MOST + 50; k++) hear('the hub', { t: `kind${k}` });
  assert.equal(lines.length, DROPLOG_MOST + 1);
  assert.match(lines.at(-1)!, /^no more of what is left out is logged/);
});

test('the limit is each sender\'s own: one that fills it hides no other\'s, nor what counts apart', () => {
  const { lines, log, hear } = receiver();
  for (let k = 0; k < DROPLOG_MOST + 50; k++) hear('one computer', { t: `kind${k}` });
  hear('another', { t: 'nap' });
  log.once('one computer (its events)', 'it sent an event it may not');
  log.once('one computer (its events)', 'it sent an event it may not');
  assert.deepEqual(lines.slice(DROPLOG_MOST), [
    `no more of what is left out is logged of one computer: ${DROPLOG_MOST} different things were`,
    'another sent what this version cannot read, so it is left out: nap (a kind it does not know)',
    'it sent an event it may not',
  ]);
});
