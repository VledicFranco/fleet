import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { browserAsked, browserHeld, browserHeldAmong, browserHost, browserKey, browserTouched, heldAnswerRefusal, hostRefusal, joinRefusal, lookRefusal, profileHolder, profilesUsed, rejoinRefusal, toolIntegrity, VIEW_GONE, VIEW_NO_BROWSER, VIEW_OLD_NODE, viewRefusal, type HostFacts, type ProfileRecord } from './index.ts';

type S = Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser' | 'browsing' | 'role' | 'grant' | 'pendingPermission'>;
const s = (id: string, more: Partial<S> = {}): S => ({ id, nodeId: 'n1', state: 'idle', browser: { profile: null }, role: 'worker', grant: 'drive', ...more });
const among = (...all: S[]) => (id: string) => all.find((x) => x.id === id);
const records = (...open: Array<[string, boolean]>) => (profile: string): ProfileRecord | null => {
  const r = open.find(([name]) => name === profile);
  return r ? { nodeId: 'n1', name: r[0], agents: r[1] } : null;
};
/** What the hub knows of a session to join: nobody at work there, no secret held, the vault open, unless `more` says so. */
const facts = (more: Partial<HostFacts> = {}, ...open: Array<[string, boolean]>): HostFacts => ({ record: records(...open), her: 'Lysica', humanActive: false, driveAll: false, held: [], entries: [], ...more });
const secret = (name: string, agents: boolean) => ({ name, note: '', agents, updatedAt: '2027-01-01T00:00:00.000Z' });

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
    joinRefusal(o.actor ?? 'human', target, o.node ?? 'n1', o.views ?? true, facts({}, ...(o.open ?? [])));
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

test('ADR-040 §6: the supervisor joins only a browser she could have been given, an isolated one or a profile the owner opened to agents, of a session she may act on', () => {
  const hers = (target: S, ...open: Array<[string, boolean]>) => joinRefusal('supervisor', target, 'n1', true, facts({ her: 'Mira' }, ...open));
  assert.equal(hers(s('h')), null, 'an isolated one, of a session she drives');
  assert.equal(hers(s('h', { browser: { profile: 'gmail' } }), ['gmail', true]), null, 'a profile open to agents');
  const closed = hers(s('h', { browser: { profile: 'gmail' } }), ['gmail', false]);
  assert.deepEqual([closed?.status, closed?.error], [403, 'that session works in the browser profile gmail, which the owner has not opened to agents (Mira may join a session with a fresh browser)']);
  assert.equal(hers(s('h', { browser: { profile: 'gmail' } }))?.status, 403, 'a profile the hub has no record of is closed');
  // What is wrong with the session is said before whether she may: a 409 tells her nothing of a profile.
  assert.equal(joinRefusal('supervisor', s('h', { state: 'exited', browser: { profile: 'gmail' } }), 'n1', true, facts())?.status, 409);
});

test('ADR-040 §6: a helper in a session\'s browser acts in that session: the supervisor starts none where she may only observe, where the owner is at work, or on a login session', () => {
  const observed = joinRefusal('supervisor', s('h', { grant: 'observe' }), 'n1', true, facts({ her: 'Mira' }));
  assert.deepEqual([observed?.status, observed?.error], [403, 'Mira may not act on that session (session grant is observe-only), and a helper in its browser acts in it: the owner starts one there, or gives Mira that session to drive']);
  assert.equal(joinRefusal('supervisor', s('h', { grant: 'observe', browser: { profile: 'gmail' } }), 'n1', true, facts({}, ['gmail', true]))?.status, 403, 'an open profile is no grant to act there');
  assert.equal(joinRefusal('supervisor', s('h', { grant: 'observe' }), 'n1', true, facts({ driveAll: true })), null, 'the owner lets her drive every worker');
  // What this hub has of that session may be over (its computer tells of it now in a way the hub cannot read): nobody but the owner is put there, whatever the old record says.
  for (const old of [s('h'), s('h', { state: 'exited' }), s('h', { browser: null })]) assert.equal(joinRefusal('supervisor', old, 'n1', true, facts(), true)?.status, 503);
  assert.equal(joinRefusal('human', s('h'), 'n1', true, facts(), true), null);
  assert.equal(joinRefusal('supervisor', s('h', { role: 'login' }), 'n1', true, facts({ driveAll: true }))?.status, 403);
  const busy = joinRefusal('supervisor', s('h'), 'n1', true, facts({ humanActive: true }));
  assert.deepEqual([busy?.status, busy?.error], [409, 'the owner is at work in that session: a helper in its browser waits until they are done']);
  for (const f of [facts(), facts({ humanActive: true }), facts({ held: ['bank'], entries: null })]) assert.equal(joinRefusal('human', s('h', { grant: 'observe' }), 'n1', true, f), null, 'the owner joins any');
});

test('ADR-040 §6: nobody but the owner starts a helper into the browser of a session that holds a secret closed to agents, nor while the vault is shut and that cannot be told', () => {
  const holds = (f: Partial<HostFacts>, actor: 'supervisor' | 'system' = 'supervisor') => hostRefusal(actor, s('h'), facts(f));
  const closed = holds({ held: ['bank', 'mail', 'bank'], entries: [secret('bank', false), secret('mail', true)] });
  assert.deepEqual([closed?.status, closed?.error], [403, 'a session in that browser holds a secret closed to agents (bank), and the browser may be logged in with it: a helper there is the owner\'s to start']);
  assert.equal(holds({ held: ['mail'], entries: [secret('bank', false), secret('mail', true)] }), null, 'the one it holds is open to agents');
  assert.equal(holds({ held: ['gone'], entries: [] }), null, 'a name no longer in the vault is not held');
  const shut = holds({ held: ['mail'], entries: null });
  assert.deepEqual([shut?.status, /the vault is not open/.test(shut!.error)], [503, true]);
  assert.equal(holds({ held: [], entries: null }), null, 'a session that holds none needs no vault');
  assert.equal(holds({ held: ['bank'], entries: [secret('bank', false)] }, 'system')?.status, 403, 'the hub itself neither');
});

test('ADR-040 §6: the supervisor starts a session again in a browser it joined only as its start would be judged now, where that session has ended or has no browser just now too (but for the owner\'s hands, which ended with it), and not where the hub cannot read that session; the hub\'s own rotation and the owner are never held back by it', () => {
  const touched = s('h', { browsing: { site: 'bank.example', held: false, touched: true } });
  const again = (actor: 'human' | 'supervisor' | 'system', host: S | undefined, f: Partial<HostFacts> = {}, unread = false) => rejoinRefusal(actor, host, facts(f), unread);
  assert.deepEqual([again('supervisor', touched)?.status, again('supervisor', touched)?.error], [403, 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start']);
  assert.equal(again('supervisor', s('h', { grant: 'observe' }))?.status, 403, 'a grant taken back since');
  assert.equal(again('supervisor', s('h'), { held: ['bank'], entries: [secret('bank', false)] })?.status, 403, 'a secret closed since');
  assert.equal(again('supervisor', s('h', { browser: { profile: 'gmail' } }))?.status, 403, 'a profile closed since');
  assert.equal(again('supervisor', s('h'), { humanActive: true })?.status, 409);
  assert.equal(again('supervisor', s('h')), null, 'nothing changed');
  // The hub itself (a rotation, P-5) moves a session that runs: it is in that browser already, whatever happened there since.
  for (const host of [touched, s('h', { grant: 'observe' }), s('h', { browser: { profile: 'gmail' } })]) assert.equal(again('system', host, { held: ['bank'], entries: [secret('bank', false)] }), null);
  assert.equal(again('human', touched), null, 'the owner always');
  // The session it joined has ended: the helper is in its browser as soon as it runs again, and nobody is asked then. Its grant and the secrets there are judged now; the owner's hands ended with that browser.
  const ended = (more: Partial<S> = {}) => s('h', { state: 'exited', browsing: { site: null, held: false, touched: true }, ...more });
  assert.equal(again('supervisor', ended()), null, 'on drive, no secret: it starts, without a browser until that session runs again');
  assert.equal(again('supervisor', ended({ grant: 'observe' }))?.status, 403);
  assert.equal(again('supervisor', ended(), { held: ['bank'], entries: [secret('bank', false)] })?.status, 403);
  assert.equal(again('supervisor', ended(), { held: ['bank'], entries: null })?.status, 503);
  // It runs without a browser (one that could not be made ready): its next start has one again, and the helper is in it with nobody asked. Judged as an ended one.
  const none = (more: Partial<S> = {}) => s('h', { browser: null, browsing: { site: null, held: false, touched: true }, ...more });
  assert.equal(again('supervisor', none()), null, 'on drive, no secret');
  assert.equal(again('supervisor', none({ grant: 'observe' }))?.status, 403);
  assert.equal(again('supervisor', none(), { held: ['bank'], entries: [secret('bank', false)] })?.status, 403);
  // Its computer tells of it in a way this hub cannot read: it may run, and nothing of it can be judged.
  assert.deepEqual([again('supervisor', undefined, {}, true)?.status, /cannot read what its computer tells/.test(again('supervisor', undefined, {}, true)!.error)], [503, true]);
  assert.equal(again('supervisor', s('h'), {}, true)?.status, 503, 'one the hub read before and no longer can: what it has of it may be over');
  assert.equal(again('system', undefined, {}, true), null);
  // Nothing to join: it starts, and finds no browser.
  for (const gone of [undefined, s('h', { browser: { profile: null, join: 'x' }, grant: 'observe' })]) assert.equal(again('supervisor', gone), null);
});

test('ADR-040 §6: the supervisor shares her own browser without a grant, which a supervisor session never has: not once the owner has held it, as its computer tells a hold, nor with a secret closed to agents; the owner\'s words to her, which are the order itself, do not close it', () => {
  const hers = (more: Partial<S> = {}, f: Partial<HostFacts> = {}) => hostRefusal('supervisor', s('lys', { role: 'supervisor', grant: 'observe', ...more }), facts(f));
  assert.equal(hers(), null);
  assert.equal(hostRefusal('supervisor', s('w', { grant: 'observe' }), facts())?.status, 403, 'a worker she only observes stays closed');
  assert.equal(hers({}, { humanActive: true }), null, 'they wrote to her within the last seconds');
  // A hold is told with `touched`, as a node tells it: closed while they hold it, and after.
  const TOUCHED = 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start';
  for (const held of [true, false]) { const r = hers({ browsing: { site: 'bank.example', held, touched: true } }, { humanActive: held }); assert.deepEqual([r?.status, r?.error], [403, TOUCHED], `held ${held}`); }
  // Were hers on a named profile (no start gives her one today), where `touched` closes nothing: a hold, told as a node tells one, waits, and it is open again once they hand back.
  const named = (held: boolean) => hostRefusal('supervisor', s('lys', { role: 'supervisor', grant: 'observe', browser: { profile: 'mail' }, browsing: { site: 'mail.example', held, touched: true } }), facts({}, ['mail', true]));
  assert.deepEqual([named(true)?.status, named(true)?.error, named(false)], [409, 'the owner holds that browser: a helper in it waits until they hand it back', null]);
  assert.equal(hostRefusal('supervisor', s('w'), facts({ humanActive: true }))?.status, 409, 'in a worker\'s session the owner typing is them at work there');
  assert.equal(hers({ browsing: { site: 'bank.example', held: false, touched: true } })?.status, 403);
  assert.equal(hers({}, { held: ['bank'], entries: [secret('bank', false)] })?.status, 403);
});

test('ADR-040: the owner holds a browser in every session that works in it: the one it belongs to and each that joined it, on that computer alone', () => {
  const host = s('h'), a = s('a', { browser: { profile: null, join: 'h' } }), b = s('b', { browser: { profile: null, join: 'h' } }), other = s('o');
  assert.deepEqual([host, a, b, other].map(browserKey), ['h', 'h', 'h', 'o']);
  const heldBy = (holder: S) => { const all = [host, a, b, other].map((x) => (x.id === holder.id ? { ...x, browsing: { site: null, held: true } } : x)); return all.map((x) => browserHeldAmong(x, all)); };
  assert.deepEqual(heldBy(host), [true, true, true, false], 'held as its own session says');
  assert.deepEqual(heldBy(a), [true, true, true, false], 'held as one that joined it says');
  assert.deepEqual(heldBy(other), [false, false, false, true]);
  assert.equal(browserHeldAmong(s('h', { nodeId: 'n2' }), [s('x', { browser: { profile: null, join: 'h' }, browsing: { site: null, held: true } })]), false, 'another computer\'s');
  assert.equal(browserHeldAmong(host, [host, a, { ...b, browsing: { site: 'example.com', held: false, touched: true } }]), false, 'held once, and handed back');
  assert.equal(browserHeldAmong(undefined, [host]), false);
});

test('ADR-040: while the owner holds a browser nobody says yes to a browser tool that asks in it, the owner neither; a no is taken, and so is a yes to any other tool', () => {
  const click = { tool: 'mcp__playwright__browser_click', summary: 'click Submit' };
  const held = s('h', { state: 'awaiting-permission', pendingPermission: click, browsing: { site: 'bank.example', held: true } });
  assert.equal(heldAnswerRefusal('human', false, held, [held]), 'You hold its browser: hand it back, then answer.');
  assert.equal(heldAnswerRefusal('supervisor', false, held, [held]), 'The owner holds its browser: a yes to a browser tool waits until they hand it back; a no is taken');
  assert.equal(heldAnswerRefusal('human', true, held, [held]), null, 'a no');
  assert.equal(heldAnswerRefusal('human', false, { ...held, pendingPermission: { tool: 'Bash', summary: 'ls' } }, [held]), null, 'another tool does not touch the page');
  assert.equal(heldAnswerRefusal('human', false, { ...held, browsing: { site: 'bank.example', held: false } }, []), null, 'handed back');
  assert.equal(heldAnswerRefusal('human', false, { ...held, pendingPermission: undefined }, [held]), null, 'a question without words names no tool');
  // One that joined the held browser asks: its tool would run in the same tabs.
  const joiner = s('j', { state: 'awaiting-permission', pendingPermission: click, browser: { profile: null, join: 'h' } });
  assert.equal(heldAnswerRefusal('human', false, joiner, [held, joiner]), 'You hold its browser: hand it back, then answer.');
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
  const join = joinRefusal('supervisor', host, 'n1', true, facts());
  assert.deepEqual([join?.status, join?.error], [403, 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start']);
  assert.equal(lookRefusal('human', host, find, records(), 'Lysica'), null);
  assert.equal(lookRefusal('human', joiner, find, records(), 'Lysica'), null);
  assert.equal(joinRefusal('human', host, 'n1', true, facts()), null, 'the owner may still add an agent to it');
  // A browser that closed and opened anew is not touched: an isolated one kept nothing.
  assert.equal(lookRefusal('supervisor', s('h', { browsing: { site: null, held: false } }), find, records(), 'Lysica'), null);
  // A named profile: its record decides, touched or not.
  const named = s('p', { browser: { profile: 'gmail' }, browsing: touched });
  assert.equal(lookRefusal('supervisor', named, among(named), records(['gmail', true]), 'Lysica'), null);
  assert.equal(joinRefusal('supervisor', named, 'n1', true, facts({}, ['gmail', true])), null);
  assert.equal(lookRefusal('supervisor', named, among(named), records(['gmail', false]), 'Lysica')?.status, 403);
});

test('ADR-040 §7: where the hub cannot tell what became of a browser since it last read of it, only the owner reads it: nobody else on a record that may be over, whatever that record says (503)', () => {
  const host = s('h'), find = among(host), named = s('p', { browser: { profile: 'gmail' } });
  assert.equal(lookRefusal('supervisor', host, find, records(), 'Lysica'), null, 'as last read: an isolated one nobody held');
  const old = lookRefusal('supervisor', host, find, records(), 'Lysica', true);
  assert.deepEqual([old?.status, /until it can, only the owner reads what it shows/.test(old?.error ?? '')], [503, true]);
  assert.equal(lookRefusal('system', host, find, records(), 'Lysica', true)?.status, 503, 'nobody but the owner');
  assert.equal(lookRefusal('supervisor', named, among(named), records(['gmail', true]), 'Lysica', true)?.status, 503, 'a profile open to agents too');
  assert.equal(lookRefusal('human', host, find, records(), 'Lysica', true), null);
  assert.equal(lookRefusal('human', named, among(named), records(['gmail', false]), 'Lysica', true), null);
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
