// The browser entry: mounts <App/> on #root and registers the service worker that makes Fleet installable (only on a
// secure origin, where browsers offer it). Bundled by build.mjs into dist/app.js.
import { createRoot } from 'react-dom/client';
import { App } from './app/index.ts';
import { BUILT_FOR } from './data/index.ts';

// Which release this page's code is, for anyone looking (and the e2e suite): see data/build.ts.
document.documentElement.dataset.build = BUILT_FOR ?? 'source';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
createRoot(root).render(<App />);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[fleet] service worker not registered:', e));
}
