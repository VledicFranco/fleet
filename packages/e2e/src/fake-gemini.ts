// A stand-in for Gemini's REST API (`POST /v1beta/models/<model>:generateContent`) for the Lysica suite: image models
// answer a PNG, speech models a WAV, a request carrying audio gets a transcription, a Google Search request a grounded
// answer, anything else a description. It records every request (model, key header, text, parts) so a test can check
// what the hub sent, and answers 400 to a wrong key, as Gemini does.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pcmToWav } from '@fleet/gemini';

export const FAKE_GEMINI_KEY = 'e2e-gemini-key';
/** A 1 x 1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
export const FAKE_TRANSCRIPT = 'wake up the fleet';

export interface SeenRequest { model: string; key: string; text: string; inline: string[]; body: Record<string, unknown> }
interface Part { text?: string; inlineData?: { mimeType: string; data: string } }

export class FakeGemini {
  readonly requests: SeenRequest[] = [];
  private constructor(private readonly server: http.Server, readonly url: string) {}

  static async start(): Promise<FakeGemini> {
    let self: FakeGemini | null = null;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => self!.answer(req, Buffer.concat(chunks).toString('utf8'), res));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    self = new FakeGemini(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    return self;
  }

  close(): Promise<void> { return new Promise((r) => this.server.close(() => r())); }

  /** Requests to models whose name contains `part`. */
  to(part: string): SeenRequest[] { return this.requests.filter((r) => r.model.includes(part)); }

  private answer(req: http.IncomingMessage, raw: string, res: http.ServerResponse): void {
    const send = (status: number, v: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const model = /\/models\/([^:]+):generateContent$/.exec(req.url ?? '')?.[1];
    if (req.method !== 'POST' || !model) return send(404, { error: { message: 'not found' } });
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { return send(400, { error: { message: 'invalid JSON' } }); }
    const parts = ((body.contents as Array<{ parts: Part[] }>)?.[0]?.parts ?? []);
    const key = String(req.headers['x-goog-api-key'] ?? '');
    this.requests.push({ model, key, text: parts.map((p) => p.text ?? '').join(' '), inline: parts.filter((p) => p.inlineData).map((p) => p.inlineData!.mimeType), body });
    if (key !== FAKE_GEMINI_KEY) return send(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
    const reply = (p: Part[], extra: Record<string, unknown> = {}) => send(200, { candidates: [{ content: { role: 'model', parts: p }, finishReason: 'STOP', ...extra }] });
    if (model.includes('image')) return reply([{ text: 'Here it is.' }, { inlineData: { mimeType: 'image/png', data: PNG } }]);
    if (model.includes('tts')) return reply([{ inlineData: { mimeType: 'audio/wav', data: pcmToWav(Buffer.alloc(4800)).toString('base64') } }]);
    if (parts.some((p) => p.inlineData?.mimeType.startsWith('audio/'))) return reply([{ text: FAKE_TRANSCRIPT }]);
    if (Array.isArray(body.tools)) return reply([{ text: 'Node 26 is the active LTS.' }], { groundingMetadata: { groundingChunks: [{ web: { title: 'nodejs.org', uri: 'https://nodejs.org/en/about/previous-releases' } }] } });
    return reply([{ text: 'A cute night elf under a crescent moon.' }]);
  }
}
