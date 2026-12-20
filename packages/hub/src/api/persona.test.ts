// The persona's routes on a real hub (V-10): the owner reads and changes who she is, the supervisor only reads it; the
// change is checked, written to the one file, audited with what it replaced, and heard in her voice at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PersonaInfo, SessionInfo } from '@fleet/protocol';
import type { Gemini } from '@fleet/gemini';
import { PersonaFile } from '../lysica/index.ts';
import { world } from './world.testkit.ts';

async function setup() {
  const voices: Array<string | undefined> = [];
  const names: string[][] = [];
  const gemini = {
    speak: async (r: { voice?: string }) => { voices.push(r.voice); return { mimeType: 'audio/wav', data: Buffer.from('wav') }; },
    transcribe: async (r: { names?: string[] }) => { names.push(r.names ?? []); return 'hello'; },
  } as unknown as Gemini;
  const w = await world(undefined, null, undefined, {}, { lysica: (_h, _d, dir) => ({ gemini, media: null, voice: 'Leda', keeper: null, persona: new PersonaFile(path.join(dir, 'persona.json'), () => {}) }) });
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

test('her name and voice are used at once, and her session is found by its own name whatever she is called', async () => {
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
