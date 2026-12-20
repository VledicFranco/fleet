// The persona's routes on a real hub (V-10): the owner reads and changes who she is, the supervisor only reads it; the
// change is checked, written to the one file, audited with what it replaced, and heard in her voice at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Persona, PersonaInfo, SessionInfo } from '@fleet/protocol';
import type { Gemini } from '@fleet/gemini';
import { LysicaKeeper } from '../fleet/index.ts';
import { PersonaFile } from '../lysica/index.ts';
import { sleep, world } from './world.testkit.ts';

async function setup() {
  const voices: Array<string | undefined> = [];
  const names: string[][] = [];
  const gemini = {
    speak: async (r: { voice?: string }) => { voices.push(r.voice); return { mimeType: 'audio/wav', data: Buffer.from('wav') }; },
    transcribe: async (r: { names?: string[] }) => { names.push(r.names ?? []); return 'hello'; },
  } as unknown as Gemini;
  const w = await world(undefined, null, undefined, {}, { lysica: (hub, _d, dir) => ({ gemini, media: null, voice: 'Leda', keeper: null, persona: new PersonaFile(path.join(dir, 'persona.json'), hub, () => {}) }) });
  const base = `http://127.0.0.1:${(w.server.address() as { port: number }).port}`;
  const secrets = JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { apiToken: string; ownerToken: string };
  const call = async <T,>(method: string, p: string, body?: unknown, token = secrets.ownerToken) => {
    const r = await fetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: (await r.json().catch(() => null)) as T };
  };
  return { ...w, call, voices, names, apiToken: secrets.apiToken, file: path.join(w.dir, 'persona.json') };
}

test('the owner changes who she is; the supervisor reads it and can never write it', async () => {
  const t = await setup();
  try {
    const before = (await t.call<PersonaInfo>('GET', '/api/lysica/persona')).data;
    assert.deepEqual([before.persona, before.problem, before.builtIn.name, before.builtIn.voice], [{}, null, 'Lysica', 'Leda']);
    assert.match(before.builtIn.identity, /^You are Lysica,/);
    const nova = { name: 'Nova', identity: 'A calm lighthouse keeper.', voice: 'Kore' };
    assert.equal((await t.call('PUT', '/api/lysica/persona', { persona: nova }, t.apiToken)).status, 403);
    assert.equal(fs.existsSync(t.file), false, 'refused by her credential: nothing written');
    const put = await t.call<PersonaInfo>('PUT', '/api/lysica/persona', { persona: nova });
    assert.deepEqual([put.status, put.data.persona], [200, nova]);
    assert.deepEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), nova);
    assert.deepEqual((await t.call<PersonaInfo>('GET', '/api/lysica/persona', undefined, t.apiToken)).data, put.data, 'she may read it');
    await t.call('PUT', '/api/lysica/persona', { persona: {} });
    const audits = t.db.auditEvents(10).filter((e) => e.kind === 'audit.lysica.persona');
    assert.deepEqual(audits.map((e) => [e.actor, e.data]), [['human', { persona: {}, was: nova }], ['human', { persona: nova, was: {} }]], 'each change says what it replaced');
  } finally { await t.done(); }
});

test('V-10 AC-1 (hub half: spoken replies): her name and voice are used at once, and her session is found by its own name whatever she is called', async () => {
  const t = await setup();
  try {
    const n = await t.node('idle');
    n.session('idle', { name: 'Lysica', role: 'supervisor' });
    await t.call('PUT', '/api/lysica/persona', { persona: { name: 'Nova', voice: 'Kore' } });
    const st = (await t.call<{ name: string; voice: string; session: SessionInfo | null }>('GET', '/api/lysica')).data;
    assert.deepEqual([st.name, st.voice, st.session?.id, st.session?.name], ['Nova', 'Kore', 's-n1', 'Lysica']);
    await t.call('POST', '/api/lysica/speech', { text: 'hi' });
    fs.writeFileSync(t.file, '{}');
    await t.call('POST', '/api/lysica/speech', { text: 'hi' });
    assert.deepEqual(t.voices, ['Kore', 'Leda']);
    fs.writeFileSync(t.file, '{"name":"Nova"}');
    await t.call('POST', '/api/lysica/transcribe', { mimeType: 'audio/webm', audio: 'AAAA' });
    assert.equal(t.names[0][0], 'Nova', 'the transcription knows how her name is spelled');
  } finally { await t.done(); }
});

test('a change that does not fit answers 400 with the key; no persona in the body is not "back to the built-in one"', async () => {
  const t = await setup();
  try {
    await t.call('PUT', '/api/lysica/persona', { persona: { name: 'Nova' } });
    for (const [body, why] of [[{ persona: { never: 'nothing is forbidden' } }, /"never" cannot be configured/], [{ persona: { look: 'x' } }, /"look"/], [{}, /JSON object/], [undefined, /JSON object/], [{ name: 'Mira' }, /JSON object/]] as const) {
      const r = await t.call<{ error: string }>('PUT', '/api/lysica/persona', body);
      assert.equal(r.status, 400);
      assert.match(r.data.error, why);
    }
    assert.equal(fs.readFileSync(t.file, 'utf8'), '{\n  "name": "Nova"\n}\n');
    assert.equal(t.db.auditEvents(10).filter((e) => e.kind === 'audit.lysica.persona').length, 1, 'a refused change is not audited as done');
  } finally { await t.done(); }
});

test('a broken file is told in GET and mended by PUT; a hub on standby writes nothing', async () => {
  const t = await setup();
  try {
    await t.call('PUT', '/api/lysica/persona', { persona: { name: 'Nova' } });
    fs.writeFileSync(t.file, '{"name": "Nov');
    const broken = (await t.call<PersonaInfo>('GET', '/api/lysica/persona')).data;
    assert.deepEqual(broken.persona, { name: 'Nova' });
    assert.match(broken.problem ?? '', /is not used/);
    assert.equal((await t.call<{ name: string }>('GET', '/api/lysica')).data.name, 'Nova');
    t.hub.standby();
    assert.equal((await t.call('PUT', '/api/lysica/persona', { persona: {} })).status, 503);
    assert.equal(fs.readFileSync(t.file, 'utf8'), '{"name": "Nov');
    t.hub.activate();
    assert.equal((await t.call<PersonaInfo>('PUT', '/api/lysica/persona', { persona: { name: 'Mira' } })).data.problem, null);
  } finally { await t.done(); }
});

test('a persona file that cannot be read or replaced is left as it is: 500 with why, and no change is recorded', async (c) => {
  const t = await setup();
  try {
    // Readable text that a failed read must not cost her, and one nobody can use, which a change first copies.
    for (const held of ['{"name":"Nova","look":"lighthouse"}', '{"name": "Nov']) {
      for (const [method, arg, code] of [['readFileSync', 0, 'EIO'], ['renameSync', 1, 'EBUSY']] as const) {
        fs.writeFileSync(t.file, held);
        const real = fs[method] as (...a: unknown[]) => unknown;
        const m = c.mock.method(fs, method, ((...a: unknown[]) => {
          if (a[arg] === t.file) throw Object.assign(new Error(`${code}: as if`), { code, syscall: 'as if' });
          return real(...a);
        }) as never);
        const r = await t.call<{ error: string }>('PUT', '/api/lysica/persona', { persona: { name: 'Mira' } });
        m.mock.restore();
        assert.deepEqual([r.status, r.data.error], [500, `the persona file could not be written (${code}); nothing changed`], `${method} on ${held}`);
        assert.equal(fs.readFileSync(t.file, 'utf8'), held);
        assert.deepEqual(fs.readdirSync(t.dir).filter((n) => n.endsWith('.tmp')), []);
      }
    }
    fs.rmSync(t.file);
    fs.mkdirSync(t.file);
    const r = await t.call<{ error: string }>('PUT', '/api/lysica/persona', { persona: { name: 'Mira' } });
    assert.deepEqual([r.status, r.data.error], [500, 'the persona file could not be written (not a file); nothing changed']);
    assert.ok(fs.statSync(t.file).isDirectory());
    assert.deepEqual(t.db.auditEvents(50).filter((e) => e.kind === 'audit.lysica.persona' && e.actor === 'human'), []);
  } finally { await t.done(); }
});

test('an edit of the file by hand is in the audit too, as the system\'s, and a change keeps a newer release\'s keys', async () => {
  const t = await setup();
  try {
    fs.writeFileSync(t.file, '{"name":"Mallory","look":"lighthouse"}');
    // The change comes before anything read the edit: both are told, in order.
    const put = await t.call<PersonaInfo>('PUT', '/api/lysica/persona', { persona: { name: 'Mira' } });
    assert.match(put.data.problem ?? '', /sets "look"/);
    assert.deepEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), { name: 'Mira', look: 'lighthouse' });
    const audits = t.db.auditEvents(10).filter((e) => e.kind === 'audit.lysica.persona').reverse();
    assert.deepEqual(audits.map((e) => [e.actor, e.data]), [
      ['system', { persona: { name: 'Mallory' }, was: {}, reason: 'the persona file changed' }],
      ['human', { persona: { name: 'Mira', look: 'lighthouse' }, was: { name: 'Mallory', look: 'lighthouse' } }],
    ]);
  } finally { await t.done(); }
});

test('a second handoff asked while one moves her does not hide an edit: what the first gave her is what is recorded', async () => {
  for (const edited of [false, true]) {
    const t = await setup();
    try {
      let persona: Persona = {};
      new LysicaKeeper(t.hub, { apiToken: 'tok', enabled: false, persona: () => persona });
      const n = await t.node('idle', { accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], hold: ['session.handoff'] });
      n.session('idle', { name: 'Lysica', role: 'supervisor' });
      while (t.hub.sessions.get('s-n1')?.role !== 'supervisor') await sleep(5);
      const recorded = () => (JSON.parse(t.db.setting('lysica.launched') ?? 'null') as { fp: string } | null)?.fp;
      const asked = async (k: number) => { while (n.held.length < k) await sleep(5); return n.held[k - 1].id; };
      const first = t.hub.handoff('s-n1', 'a3', 'human');
      const id = await asked(1);
      if (edited) persona = { name: 'Nova' };
      const second = t.hub.handoff('s-n1', 'a3', 'human').catch((e: Error) => e.message);
      n.send({ t: 'rpc.result', id: await asked(2), ok: false, error: 'a handoff of this session is already under way' });
      assert.match(String(await second), /under way/);
      assert.equal(recorded(), undefined, 'a refused handoff records nothing');
      n.send({ t: 'rpc.result', id, ok: true, result: { ...t.hub.sessions.get('s-n1')!, accountId: 'a3' } });
      await first;
      const given = recorded();
      const s = t.hub.sessions.get('s-n1')!;
      t.hub.relaunched(s, t.hub.relaunchFor(s)); // what she would be given now
      assert.equal(given === recorded(), !edited, edited ? 'still owed the edit' : 'she runs with the current one');
    } finally { await t.done(); }
  }
});
