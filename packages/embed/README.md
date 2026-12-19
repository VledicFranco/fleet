# @fleet/embed

A local text embedder for Fleet's memory, so search by meaning works out of the box and no session text leaves the
owner's computer. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)), kind adapter: it wraps one
outside thing, a model run by transformers.js (ONNX Runtime), and imports no other Fleet package. Designed in
[ADR-007](../../docs/decisions/ADR-007-harness-kernel-and-fleet-memory.md) (RFC 002 §3, task A-6); the model was chosen on measurements in
[`docs/spikes/local-embedder.md`](../../docs/spikes/local-embedder.md).

## Interface
`@fleet/embed` (`src/index.ts`):
- `localEmbedder({ cacheDir, dims?, idleMs?, firstLoadMs?, requestMs?, retryMs?, workerPath?, log? })` → `{ model,
  dims, embed(texts, 'document' | 'query'), running(), close() }`, which has the shape of `@fleet/memory`'s `Embedder`
  port.
- `LOCAL_MODEL` (model id, precision, prefixes, Matryoshka cuts), `cut(vector, dims)`, `withPrefix(text, task)`.

## Boundary
Starts one child process (`worker.ts`) on the first request and stops it after `idleMs` (5 minutes) without work; the
child exits when its parent goes. The child downloads the model once into `cacheDir` (about 320 MB from Hugging Face;
only the model is fetched, no text is sent) and reads nothing else. Never reads `~/.claude`, a credential or a
transcript (P-3): it embeds only the texts the caller hands it.

## Ports
- The child script (`workerPath`, default `worker.ts`): tests hand in `fake-worker.ts`, which answers without a model.
- Node IPC between client and child (`model.ts` `ToWorker` / `FromWorker`).

## Domain
- **Model:** EmbeddingGemma 300M, 8-bit, cut to 256 dimensions (768, 512, 256 or 128 allowed) and renormalised, with
  the task prefixes from its model card (`task: search result | query:` and `title: none | text:`). Chosen over
  `gte-small` (fails Spanish↔English) and `multilingual-e5-small` (noisy): related text scores 0.68–0.87 and unrelated
  0.29–0.46, so the model's similarity floor (0.5) separates them in both languages.
- **Footprint:** the child runs ONNX with two threads and no CPU arena: about 0.6 GB resident while it runs, about 16
  1,000-character fragments a second; it is gone when idle, so the hub process stays small.
- **Failure:** a request waits up to 15 minutes while the model loads or downloads, 60 seconds after; a dead child fails
  what it owed and a new one starts on the next request, except after a failed load (offline, the download failed):
  requests are refused at once for `retryMs` (10 minutes), since each try is a heavy process. The caller (the hub's
  indexer) backs rows off and search answers by words meanwhile.

## Inside
`model.ts` (pure: model, prefixes, cut, messages) ← `worker.ts` (the child; the only file that loads transformers.js)
and `client.ts` (the parent's side) ← `index.ts`. `fake-worker.ts` is the tests' child.

## Verification
`npm --workspace @fleet/embed test`: `embed.test.ts` (the cut and prefixes, the child started on demand and answering
in order, stopped when idle and started again, a failed batch rejected, a crashed child replaced, a model that cannot
load not tried again at once, and the messages of a child stopped for that ignored, not thrown on). The real model is
measured by the spike, not in CI: CI never downloads it (the e2e harness sets `FLEET_MEMORY_EMBED=off`).

## Observability
Through the `log` it is given (the hub prints them): the child starting, ready, stopping (idle, closed, crashed, a load
failure) and its stderr, never a text.

## Documentation
This README, [`docs/spikes/local-embedder.md`](../../docs/spikes/local-embedder.md), RFC 002 §3, `docs/spec.md`
«Memory» and the variables `FLEET_MEMORY_EMBED` and `FLEET_MEMORY_DIMS`.
