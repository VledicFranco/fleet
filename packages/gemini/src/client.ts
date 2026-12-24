// The Gemini client: one REST call shape (`models/<model>:generateContent`, key in `x-goog-api-key`) behind an injected
// fetch, for what Lysica asks of Gemini: paint or edit an image, look at images, answer (optionally grounded in Google
// Search), speak a line, transcribe a recording, and embed texts for Fleet's memory search (`batchEmbedContents`). The key never leaves this object and never appears in an
// error. Ported from Mili's adapters (mallow: mili-turn/adapters/gemini.ts and speech.ts).
import { editPrompt, transcribePrompt } from './prompts.ts';
import { asWav } from './wav.ts';

export interface Media { mimeType: string; data: Buffer }
export type AspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9' | '4:5' | '5:4' | '2:3' | '3:2' | '21:9';
export const ASPECT_RATIOS: readonly AspectRatio[] = ['1:1', '3:4', '4:3', '9:16', '16:9', '4:5', '5:4', '2:3', '3:2', '21:9'];
export type ImageSize = '1K' | '2K' | '4K';
export interface GeminiModels { image: string; text: string; tts: string; embed: string }
/** The models this key was verified against on 2026-12-12 (`GET /v1beta/models`). */
export const DEFAULT_MODELS: GeminiModels = { image: 'gemini-3-pro-image', text: 'gemini-3.8-flash', tts: 'gemini-3.8-flash-tts', embed: 'gemini-embedding-001' };
export const DEFAULT_VOICE = 'Leda';
/** The prebuilt voices `speak` can use (Gemini's speech generation docs, read on 2026-12-20). Gemini may add others. */
export const VOICES: readonly string[] = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina',
  'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix',
  'Sadachbia', 'Sadaltager', 'Sulafat',
];

export interface GeminiConfig {
  apiKey: string;
  /** The port: the global fetch in production, a stub in tests. */
  fetch?: typeof fetch;
  models?: Partial<GeminiModels>;
  baseUrl?: string;
  /** Per-call deadline for text, speech and transcription; images get three times as long. */
  timeoutMs?: number;
}

export interface Source { title: string; url: string }
export interface Gemini {
  readonly models: GeminiModels;
  image(req: { prompt: string; refs?: Media[]; aspectRatio?: AspectRatio; size?: ImageSize }): Promise<Media>;
  edit(req: { image: Media; change: string; refs?: Media[] }): Promise<Media>;
  look(req: { images: Media[]; question: string }): Promise<string>;
  ask(req: { question: string; search?: boolean; images?: Media[] }): Promise<{ text: string; sources: Source[] }>;
  speak(req: { text: string; voice?: string }): Promise<Media>;
  transcribe(req: { audio: Media; names?: string[] }): Promise<string>;
  /** One vector per text, in order, `dims` numbers each (Gemini truncates its Matryoshka vector); a document or a query. */
  embed(req: { texts: string[]; dims: number; task: 'document' | 'query'; titles?: readonly (string | null)[] }): Promise<Float32Array[]>;
}

/** A refusal or failure from Gemini, with the HTTP status the hub should answer with. */
export class GeminiError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'GeminiError'; }
}

interface Part { text?: string; thought?: boolean; inlineData?: { mimeType: string; data: string } }
interface Reply {
  embeddings?: Array<{ values?: number[] }>;
  candidates?: Array<{ content?: { parts?: Part[] }; finishReason?: string; groundingMetadata?: { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> } }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
}

const inline = (m: Media): Part => ({ inlineData: { mimeType: m.mimeType, data: m.data.toString('base64') } });

export function createGemini(cfg: GeminiConfig): Gemini {
  if (!cfg.apiKey) throw new Error('createGemini: apiKey is required');
  const doFetch = cfg.fetch ?? fetch;
  const base = (cfg.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const models: GeminiModels = { ...DEFAULT_MODELS, ...cfg.models };
  const timeoutMs = cfg.timeoutMs ?? 60_000;

  async function call(model: string, body: unknown, deadline = timeoutMs, method = 'generateContent'): Promise<Reply> {
    let res: Response;
    try {
      res = await doFetch(`${base}/models/${encodeURIComponent(model)}:${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(deadline),
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      throw new GeminiError(timedOut ? 504 : 502, timedOut ? `Gemini did not answer within ${Math.round(deadline / 1000)}s` : 'Gemini is unreachable');
    }
    const data = (await res.json().catch(() => ({}))) as Reply;
    if (res.status === 402) throw new GeminiError(402, 'the Gemini key is out of credit');
    // Gemini's own words, with the key scrubbed should they ever echo it.
    const said = String(data.error?.message ?? res.statusText).split(cfg.apiKey).join('***');
    if (!res.ok) throw new GeminiError(res.status === 429 ? 429 : res.status >= 500 ? 502 : 400, `Gemini ${res.status}: ${said}`);
    return data;
  }

  const parts = (r: Reply): Part[] => (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought);
  const textOf = (r: Reply): string => parts(r).map((p) => p.text ?? '').join('').trim();
  const why = (r: Reply): string => r.promptFeedback?.blockReason ?? r.candidates?.[0]?.finishReason ?? 'no reason given';

  /** The last non-draft picture in the answer (thinking models may send drafts first). */
  function pictureOf(r: Reply): Media {
    const p = parts(r).filter((x) => x.inlineData?.mimeType.startsWith('image/')).pop();
    if (!p?.inlineData) throw new GeminiError(422, `Gemini returned no image (${why(r)})`);
    return { mimeType: p.inlineData.mimeType, data: Buffer.from(p.inlineData.data, 'base64') };
  }

  async function image(req: { prompt: string; refs?: Media[]; aspectRatio?: AspectRatio; size?: ImageSize }): Promise<Media> {
    if (!req.prompt.trim()) throw new GeminiError(400, 'an image needs a prompt');
    const imageConfig: Record<string, string> = { aspectRatio: req.aspectRatio ?? '1:1' };
    if (req.size) imageConfig.imageSize = req.size;
    // Reference images go before the text, so the prompt can call them "Image 1", "Image 2" (Mili's guide §2).
    const r = await call(models.image, {
      contents: [{ parts: [...(req.refs ?? []).map(inline), { text: req.prompt }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig },
    }, timeoutMs * 3);
    return pictureOf(r);
  }

  return {
    models,
    image,
    edit: (req) => image({ prompt: editPrompt(req.change, (req.refs ?? []).length), refs: [req.image, ...(req.refs ?? [])] }),
    async look(req) {
      if (!req.images.length) throw new GeminiError(400, 'look needs at least one image');
      const r = await call(models.text, { contents: [{ parts: [...req.images.map(inline), { text: req.question }] }], generationConfig: { temperature: 0.3 } });
      const t = textOf(r);
      if (!t) throw new GeminiError(422, `Gemini gave no answer (${why(r)})`);
      return t;
    },
    async ask(req) {
      const r = await call(models.text, {
        contents: [{ parts: [...(req.images ?? []).map(inline), { text: req.question }] }],
        ...(req.search ? { tools: [{ google_search: {} }] } : {}),
      });
      const t = textOf(r);
      if (!t) throw new GeminiError(422, `Gemini gave no answer (${why(r)})`);
      const sources = (r.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [])
        .map((c) => ({ title: c.web?.title ?? '', url: c.web?.uri ?? '' }))
        .filter((s) => s.url);
      return { text: t, sources };
    },
    async speak(req) {
      const text = req.text.trim();
      if (!text) throw new GeminiError(400, 'nothing to say');
      // The speech models read everything they are given aloud (a style direction too), so only the words go in.
      const r = await call(models.tts, {
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voice ?? DEFAULT_VOICE } } } },
      });
      const p = parts(r).find((x) => x.inlineData?.mimeType.startsWith('audio/'));
      if (!p?.inlineData) throw new GeminiError(422, `Gemini returned no audio (${why(r)})`);
      return asWav({ mimeType: p.inlineData.mimeType, data: Buffer.from(p.inlineData.data, 'base64') });
    },
    async transcribe(req) {
      const r = await call(models.text, {
        contents: [{ parts: [inline(req.audio), { text: transcribePrompt(req.names ?? []) }] }],
        generationConfig: { temperature: 0 },
      });
      // Broken off (too long, or filtered), it is the first part of what was said, and would go to Lysica as all of it.
      const end = r.candidates?.[0]?.finishReason;
      if (end && end !== 'STOP') throw new GeminiError(422, `Gemini did not write down all that was said (${end})`);
      return textOf(r);
    },
    async embed(req) {
      if (!req.texts.length) return [];
      if (req.texts.length > 100) throw new GeminiError(400, 'embed takes at most 100 texts a call');
      const model = `models/${models.embed}`;
      const taskType = req.task === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
      const r = await call(models.embed, {
        // A title is read only with RETRIEVAL_DOCUMENT (Gemini's embedding API).
        requests: req.texts.map((text, i) => ({ model, content: { parts: [{ text }] }, taskType, outputDimensionality: req.dims, ...(req.task === 'document' && req.titles?.[i] ? { title: req.titles[i] } : {}) })),
      }, timeoutMs, 'batchEmbedContents');
      const out = (r.embeddings ?? []).map((e) => Float32Array.from(e.values ?? []));
      if (out.length !== req.texts.length || out.some((v) => v.length !== req.dims || !v.every(Number.isFinite))) {
        throw new GeminiError(422, `Gemini returned ${out.length} embeddings for ${req.texts.length} texts, or of the wrong size`);
      }
      return out;
    },
  };
}
