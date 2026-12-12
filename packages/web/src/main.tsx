// The browser entry: mounts <App/> on #root. Bundled by build.mjs into dist/app.js.
import { createRoot } from 'react-dom/client';
import { App } from './app/index.ts';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
createRoot(root).render(<App />);
