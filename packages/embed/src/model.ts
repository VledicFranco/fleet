// What the local embedder runs, pure: the model, its precision, the task prefixes EmbeddingGemma was trained with, and
// the Matryoshka cut (its vectors keep their meaning when cut to 512, 256 or 128 dimensions and renormalised).
// Measured on this repository's own probe (docs/spikes/local-embedder.md): related text scores 0.68–0.87 and
// unrelated 0.29–0.46, English and Spanish alike, so memory's similarity floor (0.5) separates them.

export const LOCAL_MODEL = {
  id: 'onnx-community/embeddinggemma-300m-ONNX',
  /** The model's files at one commit: what is downloaded never changes under Fleet (published 2025-09-04). */
  revision: '5090578d9565bb06545b4552f76e6bc2c93e4a66',
  dtype: 'q8',
  /** The name memory stores with each vector: a different model or size rebuilds them. */
  name: 'embeddinggemma-300m-q8',
  native: 768,
  cuts: [768, 512, 256, 128] as readonly number[],
  prefix: { query: 'task: search result | query: ' },
  /** Memory's similarity floor for this model: related text measured 0.57–0.87, unrelated 0.11–0.46 (the spike). */
  floor: 0.5,
} as const;

export type EmbedTask = 'document' | 'query';

/** The text as the model expects it for this task; a document's title (its context) goes where the model card puts it. */
export const withPrefix = (text: string, task: EmbedTask, title?: string | null): string =>
  task === 'query' ? LOCAL_MODEL.prefix.query + text : `title: ${title?.replace(/\s*[|\n]+\s*/g, ' ').trim() || 'none'} | text: ${text}`;

/** The first `dims` values of a vector, renormalised to unit length. */
export function cut(v: ArrayLike<number>, dims: number): Float32Array {
  const out = new Float32Array(dims);
  let norm = 0;
  for (let i = 0; i < dims; i++) { out[i] = v[i]; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dims; i++) out[i] /= norm;
  return out;
}

/** The messages between the hub's client and the embedding child (Node IPC). */
export type ToWorker = { t: 'embed'; id: number; texts: string[]; task: EmbedTask; dims: number; titles?: readonly (string | null)[] };
export type FromWorker =
  | { t: 'ready' }
  | { t: 'vectors'; id: number; vectors: number[][] }
  | { t: 'error'; id: number | null; message: string };
