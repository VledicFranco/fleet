// @fleet/gemini against a stub fetch: the request shape Gemini expects (model, key header, parts, modalities), what
// comes back (the last non-draft picture, grounded sources, WAV audio), and every failure as a GeminiError with a status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGemini, editPrompt, GeminiError, pcmToWav, transcribePrompt } from './index.ts';

interface Seen { url: string; headers: Record<string, string>; body: any }
function stub(status: number, reply: unknown): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetch: f, seen };
}
const b64 = (s: string) => Buffer.from(s).toString('base64');
const png = { mimeType: 'image/png', data: Buffer.from('PNGDATA') };

test('image: references go before the prompt, the key goes in a header, and the last non-draft picture comes back', async () => {
  const s = stub(200, { candidates: [{ content: { parts: [
    { inlineData: { mimeType: 'image/png', data: b64('draft') }, thought: true },
    { inlineData: { mimeType: 'image/jpeg', data: b64('final') } },
  ] } }] });
  const g = createGemini({ apiKey: 'k-123', fetch: s.fetch });
  const out = await g.image({ prompt: 'a moon', refs: [png], aspectRatio: '16:9', size: '2K' });
  assert.equal(out.mimeType, 'image/jpeg');
  assert.equal(out.data.toString(), 'final');
  const [req] = s.seen;
  assert.match(req.url, /models\/gemini-3-pro-image:generateContent$/);
  assert.equal(req.headers['x-goog-api-key'], 'k-123');
  assert.ok(!req.url.includes('k-123'), 'the key is never in the URL');
  assert.deepEqual(req.body.generationConfig, { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } });
  assert.equal(req.body.contents[0].parts[0].inlineData.data, png.data.toString('base64'));
  assert.equal(req.body.contents[0].parts[1].text, 'a moon');
});

test('image: no picture is a 422 that says why; a 402 says the key is out of credit; the key never shows in an error', async () => {
  const blocked = createGemini({ apiKey: 'secret-key', fetch: stub(200, { promptFeedback: { blockReason: 'SAFETY' } }).fetch });
  await assert.rejects(blocked.image({ prompt: 'x' }), (e: unknown) => e instanceof GeminiError && e.status === 422 && /SAFETY/.test(e.message));
  const broke = createGemini({ apiKey: 'secret-key', fetch: stub(402, {}).fetch });
  await assert.rejects(broke.image({ prompt: 'x' }), (e: unknown) => e instanceof GeminiError && e.status === 402 && /credit/.test(e.message));
  const bad = createGemini({ apiKey: 'secret-key', fetch: stub(400, { error: { message: 'API key secret-key? no: bad request' } }).fetch });
  await assert.rejects(bad.ask({ question: 'q' }), (e: unknown) => e instanceof GeminiError && e.status === 400 && !e.message.includes('secret-key'));
  const down = createGemini({ apiKey: 'secret-key', fetch: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
  await assert.rejects(down.ask({ question: 'q' }), (e: unknown) => e instanceof GeminiError && e.status === 502 && !e.message.includes('secret-key'));
  await assert.rejects(blocked.image({ prompt: '  ' }), (e: unknown) => e instanceof GeminiError && e.status === 400);
});

test('edit: Image 1 is the picture, the recipe locks the rest and ends with "Change nothing else"', async () => {
  const s = stub(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: b64('v2') } }] } }] });
  await createGemini({ apiKey: 'k', fetch: s.fetch }).edit({ image: png, change: 'make the sky purple' });
  const parts = s.seen[0].body.contents[0].parts;
  assert.equal(parts.length, 2);
  assert.match(parts[1].text, /^Image 1 is the picture to edit\./);
  assert.match(parts[1].text, /Change: make the sky purple/);
  assert.match(parts[1].text, /Change nothing else\.$/);
  assert.match(editPrompt('x', 2), /Images 2–3 are references/);
  assert.throws(() => editPrompt('  '));
});

test('ask: Google Search grounding is opt-in and its sources come back', async () => {
  const s = stub(200, { candidates: [{ content: { parts: [{ text: 'Node 26 ' }, { text: 'is LTS.' }] }, groundingMetadata: { groundingChunks: [{ web: { title: 'nodejs.org', uri: 'https://x/1' } }, { web: {} }] } }] });
  const g = createGemini({ apiKey: 'k', fetch: s.fetch });
  const r = await g.ask({ question: 'node lts?', search: true });
  assert.equal(r.text, 'Node 26 is LTS.');
  assert.deepEqual(r.sources, [{ title: 'nodejs.org', url: 'https://x/1' }]);
  assert.deepEqual(s.seen[0].body.tools, [{ google_search: {} }]);
  assert.match(s.seen[0].url, /gemini-3\.8-flash:generateContent$/);
  await g.ask({ question: 'no search' });
  assert.equal(s.seen[1].body.tools, undefined);
});

test('look: images then the question; an empty answer is an error', async () => {
  const s = stub(200, { candidates: [{ content: { parts: [{ text: 'A crescent moon.' }] } }] });
  assert.equal(await createGemini({ apiKey: 'k', fetch: s.fetch }).look({ images: [png], question: 'what is it?' }), 'A crescent moon.');
  assert.equal(s.seen[0].body.contents[0].parts.length, 2);
  const empty = createGemini({ apiKey: 'k', fetch: stub(200, { candidates: [{ finishReason: 'OTHER' }] }).fetch });
  await assert.rejects(empty.look({ images: [png], question: 'q' }), /OTHER/);
  await assert.rejects(empty.look({ images: [], question: 'q' }), (e: unknown) => e instanceof GeminiError && e.status === 400);
});

test('speak: only the words go in, with the voice; raw PCM comes back as a playable WAV', async () => {
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const s = stub(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] });
  const out = await createGemini({ apiKey: 'k', fetch: s.fetch }).speak({ text: ' Hello! ', voice: 'Aoede' });
  assert.equal(out.mimeType, 'audio/wav');
  assert.equal(out.data.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(out.data.readUInt32LE(24), 24_000);
  assert.equal(out.data.length, 44 + pcm.length);
  const body = s.seen[0].body;
  assert.deepEqual(body.contents, [{ parts: [{ text: 'Hello!' }] }]);
  assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');
  assert.deepEqual(body.generationConfig.responseModalities, ['AUDIO']);
  assert.match(s.seen[0].url, /gemini-3\.8-flash-tts:generateContent$/);
});

test('speak: a WAV answer passes through; transcribe sends the audio and the names', async () => {
  const wav = pcmToWav(Buffer.from([0, 0]), 24_000);
  const s = stub(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } }] } }] });
  const g = createGemini({ apiKey: 'k', fetch: s.fetch, models: { tts: 'tts-x' } });
  assert.deepEqual((await g.speak({ text: 'hi' })).data, wav);
  assert.match(s.seen[0].url, /tts-x:generateContent$/);
  const t = stub(200, { candidates: [{ content: { parts: [{ text: ' spawn two agents ' }] } }] });
  const said = await createGemini({ apiKey: 'k', fetch: t.fetch }).transcribe({ audio: { mimeType: 'audio/webm', data: Buffer.from('opus') }, names: ['Lysica'] });
  assert.equal(said, 'spawn two agents');
  assert.match(t.seen[0].body.contents[0].parts[1].text, /Names that may appear: Lysica\./);
  assert.equal(t.seen[0].body.generationConfig.temperature, 0);
  assert.doesNotMatch(transcribePrompt([]), /Names/);
});

test('transcribe: an answer that Gemini broke off is an error that says so, never the first half as if it were all; silence is no error', async () => {
  const said = (candidate: object) => createGemini({ apiKey: 'k', fetch: stub(200, { candidates: [candidate] }).fetch }).transcribe({ audio: { mimeType: 'audio/webm', data: Buffer.from('opus') } });
  const words = { content: { parts: [{ text: 'copy the session, we need to acc' }] } };
  await assert.rejects(said({ ...words, finishReason: 'MAX_TOKENS' }), (e: unknown) => e instanceof GeminiError && e.status === 422 && /MAX_TOKENS/.test(e.message));
  assert.equal(await said({ ...words, finishReason: 'STOP' }), 'copy the session, we need to acc');
  assert.equal(await said({ finishReason: 'STOP' }), '');
});

test('createGemini refuses to start without a key', () => {
  assert.throws(() => createGemini({ apiKey: '' }), /apiKey/);
});

test('embed: one batchEmbedContents call, task and size per text, vectors back in order; a wrong-sized answer is a 422', async () => {
  const s = stub(200, { embeddings: [{ values: [0.1, 0.2, 0.3] }, { values: [0.4, 0.5, 0.6] }] });
  const g = createGemini({ apiKey: 'k-9', fetch: s.fetch });
  const out = await g.embed({ texts: ['a', 'b'], dims: 3, task: 'query' });
  assert.deepEqual(out.map((v) => Array.from(v).map((n) => Math.round(n * 10))), [[1, 2, 3], [4, 5, 6]]);
  const [req] = s.seen;
  assert.match(req.url, /models\/gemini-embedding-001:batchEmbedContents$/);
  assert.equal(req.headers['x-goog-api-key'], 'k-9');
  assert.deepEqual(req.body.requests[1], { model: 'models/gemini-embedding-001', content: { parts: [{ text: 'b' }] }, taskType: 'RETRIEVAL_QUERY', outputDimensionality: 3 });
  assert.deepEqual(await g.embed({ texts: [], dims: 3, task: 'document' }), []);
  await g.embed({ texts: ['a', 'b'], dims: 3, task: 'document', titles: ['notes · laptop', null] });
  assert.equal(s.seen[1].body.requests[0].title, 'notes · laptop', 'a document title is sent');
  assert.equal('title' in s.seen[1].body.requests[1], false, 'no title, no field');
  await g.embed({ texts: ['a', 'b'], dims: 3, task: 'query', titles: ['ignored', 'ignored'] });
  assert.equal('title' in s.seen[2].body.requests[0], false, 'a query never carries one');
  const short = createGemini({ apiKey: 'k', fetch: stub(200, { embeddings: [{ values: [1, 2] }] }).fetch });
  await assert.rejects(short.embed({ texts: ['a'], dims: 3, task: 'document' }), (e: unknown) => e instanceof GeminiError && e.status === 422);
});
