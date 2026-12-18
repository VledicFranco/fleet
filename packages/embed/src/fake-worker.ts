// A stand-in for worker.ts in tests: answers like the real child without a model. Each vector is the text's length and
// the task's mark, cut and normalised as the real one would be; a text "crash" makes it exit, "fail" makes it error,
// "env" answers with how many of the hub's secrets it can see. A cache dir named "no-model" fails to load, like offline;
// one named "fails-busy" fails as worker.ts does when the model cannot load while a request waits: no "ready", then for
// each request the load error and the request's own error in the same tick, so the client reads both at once.
import { cut, type FromWorker, type ToWorker } from './model.ts';

const send = (m: FromWorker) => process.send?.(m);
const cache = process.env.FLEET_EMBED_CACHE;
process.on('disconnect', () => process.exit(0));
if (cache === 'no-model') send({ t: 'error', id: null, message: 'cannot load: offline' });
else if (cache !== 'fails-busy') send({ t: 'ready' });
const SECRETS = ['FLEET_OWNER_TOKEN', 'FLEET_API_TOKEN', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];
process.on('message', (m: ToWorker) => {
  if (cache === 'fails-busy') {
    send({ t: 'error', id: null, message: 'cannot load: offline' });
    send({ t: 'error', id: m.id, message: 'cannot load: offline' });
    return;
  }
  if (m.texts.includes('crash')) process.exit(3);
  if (m.texts.includes('env')) { send({ t: 'vectors', id: m.id, vectors: [[SECRETS.filter((k) => process.env[k]).length, process.env.PATH ? 1 : 0]] }); return; }
  if (m.texts.includes('fail')) { send({ t: 'error', id: m.id, message: 'fake failure' }); return; }
  send({ t: 'vectors', id: m.id, vectors: m.texts.map((t) => Array.from(cut([t.length, m.task === 'query' ? 1 : 2, ...new Array(767).fill(0.001)], m.dims))) });
});
