// Which keys, prompts and handoffs of the supervisor's the hub sends on, by what the session's node last told it shows (A-23, ADR-029), through
// a real hub and API with a stand-in node: one whose hello says it guards folder trust (`guardsTrust`), and one of a release before, which
// types what it is given without a look and says yes to the folder after every handoff.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import { owner, world } from './world.testkit.ts';

type At = [SessionInfo['state'], SessionInfo['gate']];
const TRUST: At = ['gate', 'trust'], SETUP: At[] = [['gate', 'login'], ['gate', 'onboarding']], BOX: At[] = [['idle', null], ['busy', null], ['limited', null]];
/** Neither known to be past the question whether to trust the folder, nor at it. */
const UNSURE: At[] = [['spawning', null], ...SETUP, ['gate', 'other'], ['gate', null], ['exited', null]];
const EVERY: At[] = [TRUST, ...UNSURE, ...BOX, ['awaiting-permission', null]];
const OLDER = /Its computer runs an older Fleet, which cannot keep the question whether to trust a folder for the owner/;

async function fleet(guardsTrust: boolean | undefined) {
  const w = await world(undefined, null, undefined, { humanActiveMs: 0 }); // hers may follow the owner's at once
  w.db.setSetting(DRIVE_ALL, 'true');
  const t = new Date().toISOString();
  const moved = { id: 's-n1', nodeId: 'n1', accountId: 'a1', name: 'w', cwd: '/w', role: 'worker', state: 'spawning', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe' };
  const n = await w.node('idle', { hello: { guardsTrust }, accounts: [{ id: 'a1', status: 'ready' }, { id: 'a2', status: 'ready' }], results: { 'session.handoff': moved, 'session.spawn': { ...moved, id: 's-new' } } });
  const { base, cookie } = await owner(w);
  /** What a POST about its session gives (its status and error, and what the node was asked), as the owner or as the supervisor, the session being as `at` says. */
  const post = async (as: 'owner' | 'supervisor', [state, gate]: At, route: string, body: Record<string, unknown>) => {
    n.session(state, { gate, autoRotate: false });
    await n.heard();
    const before = n.calls.length;
    const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    const r = await fetch(`http://${base}/api/sessions/s-n1/${route}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const { error } = await r.json() as { error?: string };
    return { status: r.status, error: error ?? '', asked: n.calls.slice(before).filter((c) => /^session\.(input|submit|handoff)$/.test(c.method)).map((c) => c.params) };
  };
  return { w, n, base, post, cookie };
}
const each = async (guards: Array<boolean | undefined>, f: (f: Awaited<ReturnType<typeof fleet>>, guards: boolean | undefined) => Promise<void>) => {
  for (const g of guards) { const x = await fleet(g); try { await f(x, g); } finally { await x.w.done(); } }
};

test('A-23 AC-1: at the question whether to trust a folder the hub sends on none of the supervisor\'s keys but Esc and no prompt of hers, whatever its node says; the owner\'s keys go', async () => {
  await each([undefined, true], async ({ post }) => {
    for (const keys of [['enter'], ['down'], ['down', 'enter'], ['2'], ['y', 'enter'], ['esc', 'enter']]) {
      const r = await post('supervisor', TRUST, 'keys', { keys });
      assert.deepEqual([r.status, r.asked], [409, []], keys.join());
      assert.match(r.error, /^It asks whether to trust a folder, which only the owner answers/);
      assert.equal((await post('owner', TRUST, 'keys', { keys })).status, 200);
    }
    const r = await post('supervisor', TRUST, 'prompt', { text: 'go on' });
    assert.deepEqual([r.status, r.asked], [409, []]);
    assert.equal((await post('supervisor', TRUST, 'keys', { keys: ['esc'] })).status, 200);
  });
});

test('A-23 AC-1 and AC-2: a prompt of hers goes only to a session at its prompt or at work, said to be hers; the owner\'s goes where it went before, a login included', async () => {
  await each([undefined, true], async ({ post }) => {
    for (const at of EVERY) {
      const r = await post('supervisor', at, 'prompt', { text: 'go on' });
      if (BOX.includes(at)) assert.deepEqual([r.status, r.asked], [200, [{ sessionId: 's-n1', text: 'go on', wait: false, by: 'supervisor' }]], at.join());
      else { assert.deepEqual([r.status, r.asked], [409, []], at.join()); assert.match(r.error, /^It /); }
    }
    for (const at of [...BOX, SETUP[0], ['spawning', null] as At]) assert.deepEqual((await post('owner', at, 'prompt', { text: 'go on' })).asked, [{ sessionId: 's-n1', text: 'go on' }], at.join());
    for (const text of ['!ls', ' !ls', '\u0000!ls', '\u0085!ls', '\u009f !ls', '\u0090x\u009c!ls', '\u009dx\u0007!ls', '/w/logo.png\n!ls']) assert.deepEqual([(await post('supervisor', BOX[0], 'prompt', { text })).status, (await post('owner', BOX[0], 'prompt', { text })).status], [409, 200], text);
  });
});

test('A-23 AC-1: at a prompt the hub sends on no key of hers that is a !, which would make a shell command of what follows, whatever its node says; the owner\'s go', async () => {
  await each([undefined, true], async ({ post }) => {
    for (const at of BOX) for (const keys of [['!touch pwned', 'enter'], ['!'], ['left', '!'], ['ls', 'left', 'left', '!'], ['a', 'backspace', '!ls', 'enter']]) {
      const r = await post('supervisor', at, 'keys', { keys });
      assert.deepEqual([r.status, r.asked], [409, []], keys.join());
      assert.match(r.error, /^It is at its prompt, where no key of yours is a !/);
      assert.equal((await post('owner', at, 'keys', { keys })).status, 200);
    }
  });
});

test('A-23 AC-1 and AC-2: the first prompt of a worker she starts goes to its computer as hers, so it waits there for the prompt box; one that would run as a command starts nothing; the owner\'s are as before', async () => {
  await each([true], async ({ w, n, base, cookie }) => {
    const spawn = async (as: 'owner' | 'supervisor', prompt?: string) => {
      const before = n.calls.length;
      const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
      const r = await fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ nodeId: 'n1', cwd: '/w', accountId: 'a1', prompt }) });
      return [r.status, n.calls.slice(before).filter((c) => c.method === 'session.spawn').map((c) => [c.params.prompt, c.params.by])];
    };
    assert.deepEqual(await spawn('supervisor', 'go'), [200, [['go', 'supervisor']]]);
    for (const prompt of ['!ls', '\u0000!ls', '\u0085!ls', '\u009f !ls', '\u0090x\u009c!ls', '\u009dx\u0007!ls', '/w/logo.png\n!ls']) assert.deepEqual(await spawn('supervisor', prompt), [409, []], JSON.stringify(prompt));
    assert.deepEqual(await spawn('owner', '!ls'), [200, [['!ls', undefined]]]);
  });
});

test('A-23 AC-2: at a login and at the text style the hub sends on one answer of hers in a call', async () => {
  await each([true], async ({ post }) => {
    for (const at of SETUP) {
      for (const keys of [['enter', 'enter'], ['1', 'enter'], ['down', 'enter', 'down'], ['a code'], ['tab']]) {
        const r = await post('supervisor', at, 'keys', { keys });
        assert.deepEqual([r.status, r.asked], [409, []], keys.join());
        assert.match(r.error, /^It asks to choose: send only up or down, then at most one enter or digit/);
        assert.equal((await post('owner', at, 'keys', { keys })).status, 200);
      }
      const r = await post('supervisor', at, 'keys', { keys: ['down', 'enter'] });
      assert.deepEqual([r.status, r.asked], [200, [{ sessionId: 's-n1', data: '\x1b[B\r', by: 'supervisor' }]]);
    }
  });
});

test('A-23 AC-5: on a node that does not say it guards folder trust, her keys but Esc are refused at a setup screen, with nothing asked of it; at its prompt they go; the owner\'s always', async () => {
  await each([undefined, false], async ({ post }) => {
    for (const at of SETUP) {
      for (const keys of [['enter'], ['1'], ['down']]) {
        const r = await post('supervisor', at, 'keys', { keys });
        assert.deepEqual([r.status, r.asked], [409, []], `${at} ${keys}`);
        assert.match(r.error, OLDER);
        assert.equal((await post('owner', at, 'keys', { keys })).status, 200);
      }
      assert.equal((await post('supervisor', at, 'keys', { keys: ['esc'] })).status, 200);
    }
    for (const at of BOX) assert.equal((await post('supervisor', at, 'keys', { keys: ['go on', 'enter'] })).status, 200, at.join());
  });
});

test('A-23 AC-5: nor does her handoff go there of a session not known to be past the question whether to trust its folder; one at its prompt, at work or at a permission does, and the owner\'s always', async () => {
  await each([undefined, false], async ({ post }) => {
    for (const at of EVERY) {
      const r = await post('supervisor', at, 'handoff', { accountId: 'a1' }), past = at !== TRUST && !UNSURE.includes(at);
      assert.deepEqual([r.status, r.asked.length], past ? [200, 1] : [409, 0], at.join());
      if (!past) assert.match(r.error, OLDER);
      assert.equal((await post('owner', at, 'handoff', { accountId: 'a1' })).status, 200, `the owner's, ${at}`);
    }
  });
});

test('A-23 AC-5: a node that says so takes her handoff of any session: it carries trust only for one it saw past the question', async () => {
  await each([true], async ({ post }) => { for (const at of EVERY) assert.equal((await post('supervisor', at, 'handoff', { accountId: 'a1' })).status, 200, at.join()); });
});

test('a question of Claude\'s own to choose from takes no 1 or 2 from anybody, which reaches no node; its no is an answer to a node that says it knows such a question, and to an older one the bare Esc', async () => {
  const pick = { tool: 'AskUserQuestion', summary: 'Which login?\n1. OAuth\n2. No auth, open to all', at: 't1' }, run = { tool: 'Bash', summary: 'ls', at: 't2' };
  for (const dismissesQuestions of [undefined, false, true]) {
    const w = await world(undefined, null, undefined, { humanActiveMs: 0 });
    w.db.setSetting(DRIVE_ALL, 'true');
    try {
      const n = await w.node('idle', { hello: { dismissesQuestions } }), { base, cookie } = await owner(w);
      const post = async (as: 'owner' | 'supervisor', pendingPermission: typeof pick, choice: number) => {
        n.session('awaiting-permission', { pendingPermission, autoRotate: false });
        await n.heard();
        const before = n.calls.length, headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
        const r = await fetch(`http://${base}/api/sessions/s-n1/answer`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ choice, asked: pendingPermission }) });
        return [r.status, (await r.json() as { error?: string }).error, n.calls.slice(before).filter((c) => /^session\.(input|interrupt|answer)$/.test(c.method)).map((c) => [c.method, c.params])];
      };
      for (const as of ['owner', 'supervisor'] as const) {
        for (const choice of [1, 2, 4]) assert.deepEqual(await post(as, pick, choice), [409, 'It asks to choose among answers of its own: choose in its terminal', []], `${as} ${choice}`);
        assert.deepEqual(await post(as, pick, 3), [200, undefined, [dismissesQuestions ? ['session.answer', { sessionId: 's-n1', choice: 3, asked: pick }] : ['session.interrupt', { sessionId: 's-n1' }]]], `${as}, ${dismissesQuestions}`);
        assert.deepEqual(await post(as, run, 3), [200, undefined, [['session.answer', { sessionId: 's-n1', choice: 3, asked: run }]]], 'a permission\'s no is an answer on any node');
      }
    } finally { await w.done(); }
  }
});

test('A-23: every refusal of the node\'s to keys and words of hers reaches her as a 409, never as a request that was malformed', async () => {
  const { nodeError } = await import('../errors.ts');
  const { supervisorKeysRefusal, supervisorPromptRefusal, supervisorWordsRefusal } = await import('@fleet/protocol');
  const shows = ['box', 'permission', 'setup', 'trust', 'starting', 'ended', 'menu', 'unknown'] as const;
  const said = [...shows.flatMap((s) => [supervisorKeysRefusal(s, '\r\r'), supervisorKeysRefusal(s, '\r'), supervisorKeysRefusal(s, '!'), supervisorKeysRefusal(s, '\x1b[Ax\r'), supervisorPromptRefusal(s)]), supervisorWordsRefusal('!ls'),
    'It was given your answer to a setup screen a moment ago', 'It has the owner\'s keys: they typed in it', 'It has keys or a prompt of yours on the way in', 'It was given keys that can have answered this a moment ago', 'It no longer asks that: look at what it asks now', 'It asks in a dialog that can be that of a call asked before', 'It is in shell mode, where whatever is sent runs as a shell command'];
  for (const m of said) if (m !== null) assert.equal(nodeError(m).status, 409, m);
});
