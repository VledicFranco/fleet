import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { browserAsked, browserHeld, browserHost, browserTouched, joinRefusal, lookRefusal, profileHolder, profilesUsed, toolIntegrity, VIEW_GONE, VIEW_NO_BROWSER, VIEW_OLD_NODE, viewRefusal, type ProfileRecord } from './index.ts';

type S = Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser' | 'browsing'>;
const s = (id: string, more: Partial<S> = {}): S => ({ id, nodeId: 'n1', state: 'idle', browser: { profile: null }, ...more });
const among = (...all: S[]) => (id: string) => all.find((x) => x.id === id);
const records = (...open: Array<[string, boolean]>) => (profile: string): ProfileRecord | null => {
  const r = open.find(([name]) => name === profile);
  return r ? { nodeId: 'n1', name: r[0], agents: r[1] } : null;
};

test('ADR-040 §6: a spawn asks to join a browser with {profile: null, join}; a profile of its own beside it, or a join that is no id, is 400', () => {
  assert.deepEqual(browserAsked({ profile: null, join: 's1' }), { browser: { profile: null, join: 's1' } });
  assert.deepEqual(browserAsked({ profile: 'gmail' }), { browser: { profile: 'gmail' } }, 'as before');
  assert.deepEqual(browserAsked({ profile: null }), { browser: { profile: null } }, 'no join is no key at all');
  for (const bad of [{ profile: 'gmail', join: 's1' }, { join: 's1' }, { profile: null, join: '' }, { profile: null, join: 3 }, { profile: null, join: 'x'.repeat(65) }]) {
    assert.equal((browserAsked(bad) as { status: number }).status, 400, JSON.stringify(bad));
  }
});

test('ADR-040 §6: a session joins the browser of a running session on its own computer that has one of its own, where that computer shares browsers', () => {
  const join = (target: S | undefined, o: { actor?: 'human' | 'supervisor'; node?: string; views?: boolean; open?: Array<[string, boolean]> } = {}) =>
    joinRefusal(o.actor ?? 'human', target, o.node ?? 'n1', o.views ?? true, records(...(o.open ?? [])), 'Lysica');
  assert.equal(join(s('h')), null);
  assert.equal(join(s('h', { state: 'busy', browser: { profile: 'gmail' } })), null, 'the owner joins any, a closed profile too');
  assert.deepEqual([join(undefined)?.status, join(undefined)?.error], [404, 'there is no such session to join']);
  assert.match(join(s('h'), { node: 'n2' })!.error, /on its own computer, and that session runs on another/);
  assert.match(join(s('h', { state: 'exited' }))!.error, /has ended/);
  assert.match(join(s('h', { browser: undefined }))!.error, /has no browser to join/);
  assert.match(join(s('h', { browser: null }))!.error, /has no browser to join/);
  assert.match(join(s('j', { browser: { profile: 'gmail', join: 'h' } }))!.error, /works in the browser of session h: join that one/);
  assert.match(join(s('h'), { views: false })!.error, /too old for two sessions to share a browser/);
  for (const refused of [join(s('h'), { node: 'n2' }), join(s('h', { state: 'exited' })), join(s('h', { browser: null })), join(s('j', { browser: { profile: null, join: 'h' } })), join(s('h'), { views: false })]) assert.equal(refused?.status, 409);
});

test('ADR-040 §6: the supervisor joins only a browser she could have been given: an isolated one, or a profile the owner opened to agents', () => {
  const hers = (target: S, ...open: Array<[string, boolean]>) => joinRefusal('supervisor', target, 'n1', true, records(...open), 'Mira');
  assert.equal(hers(s('h')), null, 'an isolated one');
  assert.equal(hers(s('h', { browser: { profile: 'gmail' } }), ['gmail', true]), null, 'a profile open to agents');
  const closed = hers(s('h', { browser: { profile: 'gmail' } }), ['gmail', false]);
  assert.deepEqual([closed?.status, closed?.error], [403, 'that session works in the browser profile gmail, which the owner has not opened to agents (Mira may join a session with a fresh browser)']);
  assert.equal(hers(s('h', { browser: { profile: 'gmail' } }))?.status, 403, 'a profile the hub has no record of is closed');
  // What is wrong with the session is said before whether she may: a 409 tells her nothing of a profile.
  assert.equal(joinRefusal('supervisor', s('h', { state: 'exited', browser: { profile: 'gmail' } }), 'n1', true, records(), 'Mira')?.status, 409);
});

test('ADR-040 §6: a session that joined a browser holds no profile: the one it joined does, for a spawn, a handoff and the list of profiles', () => {
  const host = s('h', { browser: { profile: 'gmail' } }), joiner = s('j', { browser: { profile: 'gmail', join: 'h' } });
  assert.equal(profileHolder([joiner, host], 'n1', 'gmail'), 'h');
  assert.equal(profileHolder([joiner, host], 'n1', 'gmail', 'h'), null, 'the host is handed off: its joiner does not hold its profile against it');
  assert.equal(profileHolder([joiner], 'n1', 'gmail'), null, 'a joiner left behind holds nothing');
  assert.deepEqual(profilesUsed([joiner, host]), [{ nodeId: 'n1', name: 'gmail', inUse: 'h', agents: false }]);
});

test('W-2: the browser a session works in is its own, or the one of the session it joined; the owner holds it when either says so', () => {
  const host = s('h', { browsing: { site: 'example.com', held: true } }), joiner = s('j', { browser: { profile: null, join: 'h' } });
  const find = among(host, joiner);
  assert.equal(browserHost(host, find), host);
  assert.equal(browserHost(joiner, find), host);
  assert.equal(browserHost(joiner, among(joiner)), null, 'the one it joined is gone');
  assert.equal(browserHeld(joiner, find), true, 'held on the session it joined');
  assert.equal(browserHeld(s('j', { browser: { profile: null, join: 'h' }, browsing: { site: null, held: true } }), among()), true, 'held as it reports itself');
  assert.equal(browserHeld(s('x', { browsing: { site: null, held: false } }), find), false);
  assert.equal(browserHeld(s('x'), find), false, 'no browser open');
});

test('W-2: a browser cannot be watched of a session that is gone, has none, or runs on a computer too old to show one', () => {
  assert.equal(viewRefusal(undefined, true), VIEW_GONE);
  assert.equal(viewRefusal(s('a', { browser: undefined }), true), VIEW_NO_BROWSER);
  assert.equal(viewRefusal(s('a', { browser: null }), true), VIEW_NO_BROWSER);
  assert.equal(viewRefusal(s('a'), false), VIEW_OLD_NODE);
  assert.equal(viewRefusal(s('a'), true), null);
  assert.equal(viewRefusal(s('a', { state: 'exited' }), true), null, 'an ended session\'s browser is closed, which its computer says');
});

test('ADR-040 §6, §7: an isolated browser the owner has had their hands in may hold a login of theirs: the supervisor neither reads it nor starts a helper into it, through a joiner either; the owner does both, and a named profile is judged by its record as before', () => {
  const touched = { site: 'bank.example', held: false, touched: true };
  const host = s('h', { browsing: touched }), joiner = s('j', { browser: { profile: null, join: 'h' } }), find = among(host, joiner);
  assert.deepEqual([browserTouched(host, find), browserTouched(joiner, find), browserTouched(s('x', { browsing: { site: null, held: true } }), find), browserTouched(s('x'), find)], [true, true, false, false]);
  const read = lookRefusal('supervisor', host, find, records(), 'Lysica');
  assert.deepEqual([read?.status, read?.error], [403, 'the owner has had their hands in this browser, so it may hold a login of theirs: only the owner reads what it shows']);
  assert.equal(lookRefusal('supervisor', joiner, find, records(), 'Lysica')?.status, 403, 'through a session that joined it');
  assert.equal(lookRefusal('supervisor', s('j', { browser: { profile: null, join: 'h' }, browsing: touched }), among(), records(), 'Lysica')?.status, 403, 'as the joiner itself says, where its host is not known');
  assert.equal(lookRefusal('system', host, find, records(), 'Lysica')?.status, 403, 'nobody but the owner');
  const join = joinRefusal('supervisor', host, 'n1', true, records(), 'Lysica');
  assert.deepEqual([join?.status, join?.error], [403, 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start']);
  assert.equal(lookRefusal('human', host, find, records(), 'Lysica'), null);
  assert.equal(lookRefusal('human', joiner, find, records(), 'Lysica'), null);
  assert.equal(joinRefusal('human', host, 'n1', true, records(), 'Lysica'), null, 'the owner may still add an agent to it');
  // A browser that closed and opened anew is not touched: an isolated one kept nothing.
  assert.equal(lookRefusal('supervisor', s('h', { browsing: { site: null, held: false } }), find, records(), 'Lysica'), null);
  // A named profile: its record decides, touched or not.
  const named = s('p', { browser: { profile: 'gmail' }, browsing: touched });
  assert.equal(lookRefusal('supervisor', named, among(named), records(['gmail', true]), 'Lysica'), null);
  assert.equal(joinRefusal('supervisor', named, 'n1', true, records(['gmail', true]), 'Lysica'), null);
  assert.equal(lookRefusal('supervisor', named, among(named), records(['gmail', false]), 'Lysica')?.status, 403);
});

test('ADR-040 §7: the supervisor reads what a browser shows only where she could have been given it; the owner any', () => {
  const closed = s('h', { browser: { profile: 'bank' } }), open = s('o', { browser: { profile: 'gmail' } });
  const joiner = s('j', { browser: { profile: 'bank', join: 'h' } }), find = among(closed, open, joiner);
  const rec = records(['bank', false], ['gmail', true]);
  assert.equal(lookRefusal('supervisor', s('a'), find, rec, 'Lysica'), null, 'an isolated one');
  assert.equal(lookRefusal('supervisor', open, find, rec, 'Lysica'), null, 'a profile open to agents');
  const no = lookRefusal('supervisor', closed, find, rec, 'Lysica');
  assert.deepEqual([no?.status, no?.error], [403, 'this session works in the browser profile bank, which the owner has not opened to agents: only the owner reads what it shows']);
  assert.equal(lookRefusal('supervisor', joiner, find, rec, 'Lysica')?.status, 403, 'through a session that joined it, the same');
  assert.equal(lookRefusal('supervisor', joiner, among(joiner), rec, 'Lysica')?.status, 403, 'also when the one it joined is gone: by the profile it reports');
  // The joined browser's own profile decides, whatever the joiner says of itself.
  assert.equal(lookRefusal('supervisor', s('j', { browser: { profile: null, join: 'h' } }), find, rec, 'Lysica')?.status, 403);
  assert.equal(lookRefusal('supervisor', open, find, records(), 'Lysica')?.status, 403, 'a profile with no record is closed');
  for (const any of [closed, joiner, open]) assert.equal(lookRefusal('human', any, find, rec, 'Lysica'), null);
});

test('ADR-040 §7: what fleet_browser_look answers is a page\'s words: the provenance gate counts a conversation that called it untrusted', () => {
  assert.equal(toolIntegrity('mcp__fleet__fleet_browser_look'), 'untrusted');
});
