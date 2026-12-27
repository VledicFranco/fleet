// Lysica's routes with a stub hub and a stub Gemini: waking her asks the keeper (ADR-008), skips its back-off, returns a
// live Lysica without doubling her and says why when she cannot wake; the drive switch is the owner's and is audited; the studio saves and audits what it
// paints; a Gemini refusal keeps its status; without a key the studio answers 503 and the rest still works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EVENTS_NOTE, IDLE_NOTE, RESTART_NOTE, TASKS_NOTE, type Actor, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import { GeminiError, type Gemini } from '@fleet/gemini';
import { SupervisorBudget, type Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { MediaStore } from '../lysica/index.ts';
import { apiRouter } from './features.ts';
import type { LysicaDeps } from './lysica.ts';
import type { Ctx } from './router.ts';

/** Real picture signatures: the store judges bytes, not the claimed type. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('painted')]);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');

function setup(opts: { gemini?: Partial<Gemini> | null; sessions?: SessionInfo[]; keeper?: Partial<LysicaDeps['keeper'] & object> | null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-lysica-api-'));
  const db = new Db(dir);
  const audits: Array<{ kind: string; data: unknown }> = [];
  const spawns: Array<Record<string, unknown>> = [];
  const nodes = new Map<string, NodeInfo>([
    ['off', { id: 'off', name: 'old', online: false, roots: ['/r0'] } as unknown as NodeInfo],
    ['n1', { id: 'n1', name: 'desk', online: true, roots: ['/r1', '/r2'] } as unknown as NodeInfo],
  ]);
  const sessions = new Map((opts.sessions ?? []).map((s) => [s.id, s]));
  const hub = {
    db, nodes, sessions, cfg: { publicUrl: 'http://hub' }, budget: new SupervisorBudget({}, db, sessions, { allReported: () => true, reported: () => true, unread: () => [] }),
    pickAccount: (nodeId: string) => (nodeId === 'n1' ? { id: 'acc-best' } : null),
    audit: (_a: Actor, kind: string, _r: unknown, data: unknown) => { audits.push({ kind, data }); },
    rpc: async (_n: string, _m: string, p: Record<string, unknown>) => { spawns.push(p); return { id: 'lys', name: p.name, role: p.role, model: null } as unknown as SessionInfo; },
  } as unknown as Hub;
  const gemini = opts.gemini === null ? null : ({ image: async () => ({ mimeType: 'image/png', data: PNG }), ...opts.gemini } as Gemini);
  const wakes: number[] = [];
  const keeper = opts.keeper === null ? null : {
    status: () => ({ enabled: true, state: 'awake' as const, reason: null, lastError: null, nextTryAt: null }),
    wakeNow: async () => {
      wakes.push(1);
      (hub.sessions as Map<string, SessionInfo>).set('lys', { id: 'lys', nodeId: 'n1', role: 'supervisor', name: 'Lysica', state: 'spawning', createdAt: '2026-12-14' } as SessionInfo);
      return { enabled: true, state: 'waking' as const, reason: null, lastError: null, nextTryAt: null };
    },
    allReported: () => true,
    startFresh: async () => {
      wakes.push(2);
      (hub.sessions as Map<string, SessionInfo>).set('fresh', { id: 'fresh', nodeId: 'n1', role: 'supervisor', name: 'Lysica', state: 'spawning', createdAt: '2026-12-15' } as SessionInfo);
      return { enabled: true, state: 'waking' as const, reason: null, lastError: null, nextTryAt: null };
    },
    settle: async () => ({ enabled: true, state: 'asleep' as const, reason: 'you put her to sleep', lastError: null, nextTryAt: null }),
    ...opts.keeper,
  };
  const router = apiRouter(hub, { lysica: { gemini, media: new MediaStore(path.join(dir, 'media'), db), voice: 'Leda', keeper } });
  const call = async (method: string, p: string, actor: Actor, body: Record<string, unknown> = {}) => {
    const hit = router.match(method, p.split('?')[0]);
    assert.ok(hit, `${method} ${p} exists`);
    if (hit.route.humanOnly && actor !== 'human') throw new HttpError(403, 'only the owner can do this');
    const res = { headersSent: false, writeHead() { this.headersSent = true; }, end() {} };
    return hit.route.h({ actor, body, params: hit.raw.map(decodeURIComponent), url: new URL(`http://x${p}`), res, apiToken: 'api-tok' } as unknown as Ctx);
  };
  const done = () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { call, audits, spawns, wakes, db, done, hub };
}

test('waking Lysica asks the keeper now, returns a live Lysica without doubling her, and says why she cannot wake', async () => {
  const t = setup();
  try {
    assert.equal(((await t.call('POST', '/api/lysica', 'human')) as SessionInfo).id, 'lys');
    assert.equal(t.wakes.length, 1);
    await assert.rejects(t.call('POST', '/api/lysica', 'supervisor'), (e: unknown) => e instanceof HttpError && e.status === 403);
    assert.deepEqual(((await t.call('GET', '/api/lysica', 'human')) as { keeper: { state: string } }).keeper.state, 'awake');
    assert.ok(t.audits.some((a) => a.kind === 'lysica.wake'), 'the owner\'s "Try now" is audited as theirs');
  } finally { t.done(); }
  const sleepy = setup();
  try {
    await assert.rejects(sleepy.call('POST', '/api/lysica/sleep', 'supervisor'), (e: unknown) => e instanceof HttpError && e.status === 403);
    assert.equal(((await sleepy.call('POST', '/api/lysica/sleep', 'human')) as { state: string }).state, 'asleep');
    assert.equal(sleepy.db.setting('lysica.asleep'), 'true');
    assert.ok(sleepy.audits.some((a) => a.kind === 'lysica.sleep'));
    await sleepy.call('POST', '/api/lysica', 'human');
    assert.equal(sleepy.db.setting('lysica.asleep'), 'false', 'waking her clears the switch');
    // A failed stop left her running: Wake still clears Sleep, or the keeper would stop her against the owner's word.
    sleepy.db.setSetting('lysica.asleep', 'true');
    sleepy.hub.sessions.set('lys', { id: 'lys', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', cwd: '/c', createdAt: '2026-12-14T00:00:00Z' } as SessionInfo);
    const wakes = sleepy.audits.filter((a) => a.kind === 'lysica.wake').length;
    await sleepy.call('POST', '/api/lysica', 'human');
    assert.equal(sleepy.db.setting('lysica.asleep'), 'false');
    assert.equal(sleepy.audits.filter((a) => a.kind === 'lysica.wake').length, wakes + 1, 'clearing Sleep is audited');
    assert.equal(((await sleepy.call('GET', '/api/lysica', 'human')) as { asleep: boolean }).asleep, false);
  } finally { sleepy.done(); }
  const awake = setup({ sessions: [{ id: 'l1', nodeId: 'n1', role: 'supervisor', name: 'Lysica', state: 'idle', createdAt: '2026-12-12' } as SessionInfo] });
  try {
    assert.equal(((await awake.call('POST', '/api/lysica', 'human')) as SessionInfo).id, 'l1');
    assert.equal(awake.wakes.length, 0, 'a live Lysica is returned, not doubled');
  } finally { awake.done(); }
  const stuck = setup({ keeper: { wakeNow: async () => ({ enabled: true, state: 'waiting' as const, reason: 'no computer is online', lastError: null, nextTryAt: null }) } });
  try {
    await assert.rejects(stuck.call('POST', '/api/lysica', 'human'), (e: unknown) => e instanceof HttpError && e.status === 409 && /no computer is online/.test(e.message));
  } finally { stuck.done(); }
});

test('her last reply is the newest she gave in words, however much the rest of the fleet did since, and only of the session she is now', async () => {
  const t = setup({ sessions: [{ id: 'l1', nodeId: 'n1', role: 'supervisor', name: 'Lysica', state: 'idle', createdAt: '2026-12-12' } as SessionInfo] });
  try {
    const last = async () => ((await t.call('GET', '/api/lysica', 'human')) as { lastReply: unknown }).lastReply;
    const stop = (sessionId: string, lastMessage?: string) => t.db.addEvent({ at: '2026-12-19T10:00:00Z', sessionId, kind: 'hook.Stop', data: { lastMessage } });
    stop('before', 'of an earlier conversation');
    assert.equal(await last(), null, 'she has said nothing yet');
    stop('l1', 'the first');
    const { id } = stop('l1', 'All three are done.');
    for (const silent of [undefined, '', ' \n']) stop('l1', silent);
    t.db.addEvent({ at: '2026-12-19T10:01:00Z', sessionId: 'l1', kind: 'hook.UserPromptSubmit', data: { prompt: 'and now?' } });
    for (let i = 0; i < 600; i++) stop('worker', `worker ${i}`);
    assert.deepEqual(await last(), { id, at: '2026-12-19T10:00:00Z', text: 'All three are done.' });
    t.hub.sessions.clear();
    assert.equal(await last(), null, 'nobody is she now');
  } finally { t.done(); }
});

test('A-25 AC-6 to AC-8: her sentence on ended work that the owner has not seen is given apart from her last reply, whatever she answered since and whoever she is now, until they saw it on any device', async () => {
  const t = setup({ sessions: [{ id: 'l2', nodeId: 'n1', role: 'supervisor', name: 'Lysica', state: 'idle', createdAt: '2026-12-13' } as SessionInfo] });
  try {
    const log = (kind: string, data: Record<string, unknown>, sessionId = 'l2') => t.db.addEvent({ at: '2026-12-19T10:00:00Z', sessionId, kind, data }).id;
    const prompt = (text: string, s?: string) => log('hook.UserPromptSubmit', { prompt: text }, s), says = (lastMessage?: string, s?: string) => log('hook.Stop', { lastMessage }, s);
    const status = async () => await t.call('GET', '/api/lysica', 'human') as { lastReply: { text: string } | null; endedWork: Array<{ id: number; text: string; tasks: number[] }> };
    const ended = (key: string) => {
      const { id } = t.db.tasks.add({ key, objective: 'PLANTED', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'supervisor' }).task;
      t.db.tasks.update(id, { attempts: 0 }, { status: 'solved', toldIn: 0 });
      return id;
    };
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(ended);
    t.db.tasks.told([a, b], prompt(`${TASKS_NOTE.begins} 2`, 'l1')); // of a session of hers since replaced
    assert.deepEqual((await status()).endedWork, [], 'she has not said it yet');
    says(' ', 'l1');
    prompt(RESTART_NOTE.begins, 'l1');
    const first = says('The notes are written; the build is broken.', 'l1');
    t.db.tasks.told([c], prompt(`${TASKS_NOTE.begins} 1`));
    const second = says('The site is up.');
    prompt(EVENTS_NOTE.begins);
    const other = says('Nothing in the mail needs you.');
    t.db.tasks.told([d], prompt(`${TASKS_NOTE.begins} 1 `));
    prompt(IDLE_NOTE.begins);
    says('None needed anything.');
    assert.deepEqual((await status()).endedWork, [{ id: first, at: '2026-12-19T10:00:00Z', text: 'The notes are written; the build is broken.', tasks: [a, b] }, { id: second, at: '2026-12-19T10:00:00Z', text: 'The site is up.', tasks: [c] }], 'AC-6, AC-7: both, the oldest first, and no answer to another note for one');
    assert.equal((await status()).lastReply?.text, 'None needed anything.', 'as before: it is unread');
    // Read on one device, while another that knows less says so later.
    await t.call('PUT', '/api/state/lysica.seen', 'human', { value: other });
    await t.call('PUT', '/api/state/lysica.seen', 'human', { value: first });
    assert.deepEqual((await status()).endedWork, [], 'AC-8');
    // She was interrupted before she said a word, or ended without one: what she says to the owner then, or of the next work, is not on this one.
    const [e, f, g] = ['e', 'f', 'g'].map(ended);
    t.db.tasks.told([e], prompt(`${TASKS_NOTE.begins} 1 (note 4`));
    prompt('What is the weather?');
    says('Sunny.');
    t.db.tasks.told([f], prompt(`${TASKS_NOTE.begins} 1 (note 5`));
    says('');
    t.db.tasks.told([g], prompt(`${TASKS_NOTE.begins} 1 (note 6`));
    says('The shop is up.');
    assert.deepEqual((await status()).endedWork.map((x) => [x.text, x.tasks]), [['The shop is up.', [g]]], 'one reply is given once, on the work it is about');
  } finally { t.done(); }
});

test('the drive switch is the owner\'s, persists and is audited', async () => {
  const t = setup();
  try {
    assert.equal(((await t.call('GET', '/api/lysica', 'human')) as { driveAll: boolean }).driveAll, false);
    await assert.rejects(t.call('POST', '/api/lysica/drive', 'supervisor', { drive: true }), (e: unknown) => e instanceof HttpError && e.status === 403);
    await t.call('POST', '/api/lysica/drive', 'human', { drive: true });
    assert.equal(((await t.call('GET', '/api/lysica', 'supervisor')) as { driveAll: boolean }).driveAll, true);
    assert.deepEqual(t.audits.at(-1), { kind: 'lysica.drive', data: { driveAll: true } });
    await t.call('POST', '/api/lysica/drive', 'human', { drive: 'yes' });
    assert.equal(t.db.setting('supervisor.driveAll'), 'false', 'only a literal true turns it on');
  } finally { t.done(); }
});

test('the studio: a painting is saved, listed, served by id and audited; refs must exist; Gemini refusals keep their status', async () => {
  const seen: unknown[] = [];
  const t = setup({ gemini: {
    image: async (req) => { seen.push(req); return { mimeType: 'image/png', data: PNG }; },
    edit: async () => { throw new GeminiError(422, 'Gemini returned no image (SAFETY)'); },
  } });
  try {
    const m = (await t.call('POST', '/api/lysica/images', 'supervisor', { prompt: 'a moonlit glade', aspectRatio: '16:9', size: '2K' })) as { id: string; markdown: string };
    assert.match(m.markdown, /^!\[a moonlit glade\]\(\/api\/lysica\/media\/[a-f0-9]{16}\)$/);
    assert.deepEqual((seen[0] as { aspectRatio: string }).aspectRatio, '16:9');
    assert.ok(t.audits.some((a) => a.kind === 'lysica.image'));
    const list = (await t.call('GET', '/api/lysica/media', 'human')) as { items: Array<{ id: string }> };
    assert.deepEqual(list.items.map((x) => x.id), [m.id]);
    assert.equal(await t.call('GET', `/api/lysica/media/${m.id}`, 'human'), null, 'bytes went out on the response');
    await assert.rejects(t.call('GET', '/api/lysica/media/..%2Ffleet.db', 'human'), (e: unknown) => e instanceof HttpError && e.status === 404);
    await assert.rejects(t.call('POST', '/api/lysica/images', 'human', { prompt: 'x', refs: ['0123456789abcdef'] }), (e: unknown) => e instanceof HttpError && e.status === 404);
    await assert.rejects(t.call('POST', '/api/lysica/images', 'human', { prompt: 'x', aspectRatio: '7:3' }), (e: unknown) => e instanceof HttpError && e.status === 400);
    await assert.rejects(t.call('POST', `/api/lysica/images/${m.id}/edit`, 'human', { change: 'add a cat' }), (e: unknown) => e instanceof HttpError && e.status === 422 && /SAFETY/.test(e.message));
    await assert.rejects(t.call('POST', '/api/lysica/media', 'supervisor', { mimeType: 'text/html', data: 'PGI+' }), (e: unknown) => e instanceof HttpError && e.status === 415);
    await assert.rejects(t.call('POST', '/api/lysica/media', 'supervisor', { mimeType: 'image/png', data: Buffer.from('NOT-AN-IMAGE secret').toString('base64') }),
      (e: unknown) => e instanceof HttpError && e.status === 415, 'a claimed type is not enough: the bytes must be a picture');
    const up = (await t.call('POST', '/api/lysica/media', 'supervisor', { mimeType: 'image/png', data: WEBP.toString('base64'), name: 'ref.webp' })) as { kind: string; mime: string };
    assert.equal(up.kind, 'upload');
    assert.equal(up.mime, 'image/webp', 'the bytes decide the type');
    for (const limit of ['abc', '2.5', '-1', '9999']) assert.ok(Array.isArray(((await t.call('GET', `/api/lysica/media?limit=${limit}`, 'human')) as { items: unknown[] }).items), limit);
  } finally { t.done(); }
});

test('without a Gemini key the studio and voice answer 503; status, waking and pictures still work', async () => {
  const t = setup({ gemini: null });
  try {
    assert.equal(((await t.call('GET', '/api/lysica', 'human')) as { gemini: boolean }).gemini, false);
    for (const [p, body] of [['/api/lysica/images', { prompt: 'x' }], ['/api/lysica/ask', { question: 'x' }], ['/api/lysica/speech', { text: 'hi' }]] as const) {
      await assert.rejects(t.call('POST', p, 'human', body), (e: unknown) => e instanceof HttpError && e.status === 503 && /GEMINI_API_KEY/.test(e.message), p);
    }
    assert.deepEqual(await t.call('GET', '/api/lysica/media', 'human'), { items: [] });
  } finally { t.done(); }
});

test('voice is the owner\'s: speech and transcription refuse the supervisor and odd types', async () => {
  const t = setup({ gemini: { transcribe: async (req) => (req.names?.includes('Lysica') ? 'wake the fleet' : '') } });
  try {
    await assert.rejects(t.call('POST', '/api/lysica/transcribe', 'supervisor', { audio: 'AAAA', mimeType: 'audio/webm' }), (e: unknown) => e instanceof HttpError && e.status === 403);
    await assert.rejects(t.call('POST', '/api/lysica/transcribe', 'human', { audio: 'AAAA', mimeType: 'video/mp4' }), (e: unknown) => e instanceof HttpError && e.status === 415);
    assert.deepEqual(await t.call('POST', '/api/lysica/transcribe', 'human', { audio: 'AAAA', mimeType: 'audio/webm;codecs=opus' }), { text: 'wake the fleet' });
    await assert.rejects(t.call('POST', '/api/lysica/speech', 'human', { text: 'x'.repeat(2000) }), (e: unknown) => e instanceof HttpError && e.status === 400);
  } finally { t.done(); }
});

test('"start her afresh" is the owner\'s alone and audited, and waits until every computer has reported', async () => {
  const t = setup();
  try {
    await assert.rejects(t.call('POST', '/api/lysica', 'supervisor', { fresh: true }), (e: unknown) => e instanceof HttpError && e.status === 403);
    const fresh = (await t.call('POST', '/api/lysica', 'human', { fresh: true })) as SessionInfo;
    assert.ok(t.wakes.includes(2), 'the keeper was asked to start her afresh');
    assert.equal(fresh.name, 'Lysica');
    assert.ok(t.audits.some((a) => a.kind === 'lysica.wake' && (a.data as { fresh: boolean }).fresh));
    t.db.setSetting('lysica.retired', JSON.stringify(['old']));
    const st = (await t.call('GET', '/api/lysica', 'human')) as { retired: string[]; allReported: boolean };
    assert.deepEqual(st.retired, ['old']);
    assert.equal(st.allReported, true);
  } finally { t.done(); }
  const early = setup({ keeper: { allReported: () => false } });
  try {
    early.db.setSetting('lysica.asleep', 'true');
    await assert.rejects(early.call('POST', '/api/lysica', 'human', { fresh: true }), (e: unknown) => e instanceof HttpError && e.status === 409);
    assert.equal(early.wakes.length, 0);
    assert.equal(early.db.setting('lysica.asleep'), 'true', 'a refused request changes nothing');
    assert.ok(!early.audits.some((a) => a.kind === 'lysica.wake'));
  } finally { early.done(); }
});
