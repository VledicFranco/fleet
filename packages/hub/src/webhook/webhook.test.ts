// The signed webhook (ADR-020 §7) without a server: the signature against a published example, every reason to refuse, how
// a body becomes an event, and which vault entries are senders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NewOutsideEvent, type VaultEntry } from '@fleet/protocol';
import type { EventDoor } from '../events/index.ts';
import { WebhookSource } from './index.ts';
import { keyOf, refusal, sign, TOLERANCE_MS } from './signature.ts';
import { eventOf } from './source.ts';

const key = Buffer.alloc(32, 7);
const secret = `whsec_${key.toString('base64')}`;
const now = Date.parse('2027-01-01T00:00:00.000Z');
const body = Buffer.from('{"type":"build.failed","summary":"The build failed"}');
function signed(o: { id?: string; at?: number; body?: Buffer; key?: Buffer } = {}) {
  const id = o.id ?? 'msg_1', timestamp = String(Math.floor((o.at ?? now) / 1000));
  return { id, timestamp, signature: `v1,${sign(o.key ?? key, id, timestamp, o.body ?? body)}` };
}

test('the signature is the one Svix publishes for its example', () => {
  // https://docs.svix.com/receiving/verifying-payloads/how-manual; that secret is too short for this route (18 bytes).
  const example = Buffer.from('plJ3nmyCDGBKInavdOK15jsl', 'base64');
  assert.equal(sign(example, 'msg_loFOjxBNrRLzqYUf', '1731705121', Buffer.from('{"event_type":"ping","data":{"success":true}}')), 'rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=');
});

test('a secret is whsec_ and the base64 of 24 to 64 bytes', () => {
  assert.deepEqual(keyOf(secret), key);
  assert.deepEqual(keyOf(`${secret}\n`), key, 'pasted with its line end');
  const of = (n: number) => `whsec_${Buffer.alloc(n, 1).toString('base64')}`;
  assert.deepEqual([of(23), of(24), of(64), of(65)].map((s) => keyOf(s) !== null), [false, true, true, false]);
  for (const s of ['', 'whsec_', secret.slice(6), `whsec_${'!'.repeat(40)}`, `${secret} ${secret}`]) assert.equal(keyOf(s), null, s);
});

test('a request is accepted only with its exact body, its id and its time, signed by this secret within five minutes', () => {
  assert.equal(refusal(key, signed(), body, now), null);
  for (const at of [now - TOLERANCE_MS, now + TOLERANCE_MS]) assert.equal(refusal(key, signed({ at }), body, now), null);
  for (const at of [now - TOLERANCE_MS - 1000, now + TOLERANCE_MS + 1000]) assert.match(refusal(key, signed({ at }), body, now)!, /5 minutes/);
  const good = signed();
  const wrong = { 'another body': [good, Buffer.from(`${body} `)], 'another id': [{ ...good, id: 'msg_2' }, body], 'another time': [{ ...good, timestamp: String(Number(good.timestamp) + 1) }, body], 'another secret': [signed({ key: Buffer.alloc(32, 8) }), body] } as const;
  for (const [what, [h, b]] of Object.entries(wrong)) assert.match(refusal(key, h, b, now)!, /signature/, what);
});

test('a header that is missing or no such thing is refused, and an id that could be cut elsewhere too', () => {
  const good = signed();
  for (const signature of ['', 'v1', 'v1,', good.signature.slice(3), good.signature.slice(0, -4), good.signature.replace('v1,', 'v1a,'), good.signature.replace('v1,', 'v2,')]) assert.match(refusal(key, { ...good, signature }, body, now)!, /signature/, signature);
  for (const id of ['', 'a.b', 'a b', 'x'.repeat(1001)]) assert.match(refusal(key, signed({ id }), body, now)!, /webhook-id/, id.slice(0, 9));
  for (const timestamp of ['', 'now', '1e9', '-1', '1731705121.5', '9'.repeat(13)]) assert.match(refusal(key, { ...good, timestamp, signature: `v1,${sign(key, good.id, timestamp, body)}` }, body, now)!, /webhook-timestamp/, timestamp);
});

test('while a secret changes, a request signed with both is accepted by either', () => {
  const other = Buffer.alloc(32, 8);
  const both = { ...signed(), signature: `v1a,AAAA ${signed({ key: other }).signature} ${signed().signature}` };
  assert.deepEqual([refusal(key, both, body, now), refusal(other, both, body, now)], [null, null]);
});

test('a body becomes an event the door takes: its type, time and summary when they are such, and the whole of it', () => {
  const of = (v: unknown) => { const e = eventOf('msg_1', Buffer.from(JSON.stringify(v))); if (e) NewOutsideEvent.parse(e); return e; };
  const full = { type: 'Issue.Opened', timestamp: '2026-12-31T23:00:00Z', summary: 'The export fails', data: { n: 1 } };
  assert.deepEqual(of(full), { key: 'msg_1', kind: 'issue.opened', at: full.timestamp, summary: full.summary, payload: full });
  assert.deepEqual(of({ type: 'issue.opened', timestamp: 1731705121 }), { key: 'msg_1', kind: 'issue.opened', summary: 'issue.opened', payload: { type: 'issue.opened', timestamp: 1731705121 } });
  for (const type of ['fleet.turned_away', 'do this now', 7, '', undefined]) assert.equal(of({ type })?.kind, 'event', String(type));
  for (const v of [[], 'x', 1, null]) assert.equal(of(v), null, JSON.stringify(v));
  assert.equal(eventOf('msg_1', Buffer.from('{')), null);
  assert.equal(eventOf('msg_1', Buffer.alloc(0)), null);
});

test('a vault entry webhook.<origin> is a sender; one open to agents, changed outside or with no such secret is not, and says why', () => {
  const entry = (name: string, o: Partial<VaultEntry> = {}): VaultEntry => ({ name, note: '', agents: false, updatedAt: '', ...o });
  let entries = [entry('webhook.ci'), entry('webhook.open', { agents: true }), entry('webhook.bad'), entry('webhook.torn', { tampered: true }), entry('webhook.a.b'), entry('GITHUB_TOKEN')];
  const vault = { list: () => entries, get: (name: string) => { if (name === 'webhook.torn') throw new Error('tampered'); return name === 'webhook.bad' ? 'hunter2' : secret; } };
  const took: string[] = [];
  const door: EventDoor = { offer: (origin, e) => { took.push(`${origin} ${e.key}`); return 'kept'; } };
  const source = new WebhookSource(vault, () => now);
  assert.equal(source.receive('ci', signed(), body), 'standby', 'not started: no door');
  source.start(door);
  const problems = () => Object.fromEntries(source.origins().map((o) => [o.id, o.problem ?? '']));
  assert.deepEqual(Object.keys(problems()), ['ci', 'open', 'bad', 'torn']);
  assert.deepEqual([problems().ci, /open to agents/.test(problems().open), /whsec_/.test(problems().bad), /changed outside/.test(problems().torn)], ['', true, true, true]);
  assert.match(problems().open, /replace it .* with a new secret/, 'closing it is not enough: an agent may have read it');
  for (const origin of ['open', 'bad', 'torn', 'a.b', 'nobody', '', '__proto__']) assert.equal(source.receive(origin, signed(), body), 'refused', origin);

  assert.equal(source.receive('ci', signed({ at: now - 3_600_000 }), body), 'refused');
  assert.match(problems().ci, /last request was refused: it was signed more than 5 minutes/);
  assert.equal(source.receive('ci', signed(), body), 'kept');
  assert.equal(problems().ci, '', 'one that is accepted clears it');
  assert.equal(source.receive('ci', signed({ body: Buffer.from('[]') }), Buffer.from('[]')), 'unreadable');
  assert.deepEqual(took, ['ci msg_1']);
  assert.ok(!JSON.stringify(source.origins()).includes(secret.slice(6)));

  entries = []; // deleting the entry ends the sender
  assert.equal(source.receive('ci', signed(), body), 'refused');
  assert.deepEqual(new WebhookSource(null).origins(), []);
});

test('a refusal opens the same secrets and computes one signature, whoever it was for: what takes time is the same', (t) => {
  const entry = (name: string, agents = false): VaultEntry => ({ name, note: '', agents, updatedAt: '' });
  const opened: string[] = [];
  const vault = { list: () => { opened.push('list'); return [entry('webhook.ci'), entry('webhook.open', true), entry('webhook.weak')]; }, get: (name: string) => { opened.push(name); return name === 'webhook.weak' ? 'hunter2' : secret; } };
  const source = new WebhookSource(vault, () => now);
  source.start({ offer: () => 'kept' });
  const hmac = t.mock.method(crypto, 'createHmac');
  const random = t.mock.method(crypto, 'randomBytes');
  const bad = [signed({ key: Buffer.alloc(32, 8) }), signed({ at: now - 3_600_000 }), { id: '', timestamp: '', signature: '' }];
  for (const origin of ['nobody', 'ci', 'open', 'weak']) for (const headers of bad) {
    opened.length = 0;
    hmac.mock.resetCalls();
    random.mock.resetCalls();
    assert.equal(source.receive(origin, headers, body), 'refused');
    assert.deepEqual([opened, hmac.mock.callCount(), random.mock.callCount()], [['list', 'webhook.ci', 'webhook.open', 'webhook.weak'], 1, 1], `${origin} ${headers.id}`);
  }
});
