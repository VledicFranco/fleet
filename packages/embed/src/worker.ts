// The embedding child: loads EmbeddingGemma once (downloading it into FLEET_EMBED_CACHE the first time, ~320 MB, from
// Hugging Face; no text is sent anywhere), then answers each `embed` message from its parent with unit vectors cut to
// the size asked. It exits when its parent goes (the IPC channel closes), so it never outlives the hub.
import { LOCAL_MODEL, cut, withPrefix, type FromWorker, type ToWorker } from './model.ts';

const send = (m: FromWorker) => process.send?.(m);
if (!process.send) {
  console.error('[fleet-embed] the worker runs only as a child of the hub');
  process.exit(2);
}
process.on('disconnect', () => process.exit(0));

const loading = (async () => {
  const { pipeline, env } = await import('@huggingface/transformers');
  if (process.env.FLEET_EMBED_CACHE) env.cacheDir = process.env.FLEET_EMBED_CACHE;
  return pipeline('feature-extraction', LOCAL_MODEL.id, {
    dtype: LOCAL_MODEL.dtype,
    revision: LOCAL_MODEL.revision,
    // Two threads and no CPU arena: about 0.6 GB resident instead of 1.8 GB, at about 16 fragments a second.
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1, enableCpuMemArena: false },
  });
})();
loading.then(() => send({ t: 'ready' }), (e: unknown) => send({ t: 'error', id: null, message: `cannot load ${LOCAL_MODEL.id}: ${e instanceof Error ? e.message : e}` }));

// One request at a time: the model is one session, and the hub's indexer sends one batch at a time anyway.
let queue: Promise<void> = Promise.resolve();
process.on('message', (m: ToWorker) => {
  if (m?.t !== 'embed') return;
  queue = queue.then(async () => {
    try {
      const fe = await loading;
      const out = await fe(m.texts.map((t, i) => withPrefix(t, m.task, m.titles?.[i])), { pooling: 'mean', normalize: true });
      const rows = out.tolist() as number[][];
      send({ t: 'vectors', id: m.id, vectors: rows.map((r) => Array.from(cut(r, m.dims))) });
    } catch (e) {
      send({ t: 'error', id: m.id, message: e instanceof Error ? e.message : String(e) });
    }
  });
});
