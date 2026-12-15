// A stand-in for worker.ts in tests: answers like the real child without a model. Each vector is the text's length and
// the task's mark, cut and normalised as the real one would be; a text "crash" makes it exit, "fail" makes it error.
import { cut, type FromWorker, type ToWorker } from './model.ts';

const send = (m: FromWorker) => process.send?.(m);
process.on('disconnect', () => process.exit(0));
send({ t: 'ready' });
process.on('message', (m: ToWorker) => {
  if (m.texts.includes('crash')) process.exit(3);
  if (m.texts.includes('fail')) { send({ t: 'error', id: m.id, message: 'fake failure' }); return; }
  send({ t: 'vectors', id: m.id, vectors: m.texts.map((t) => Array.from(cut([t.length, m.task === 'query' ? 1 : 2, ...new Array(767).fill(0.001)], m.dims))) });
});
