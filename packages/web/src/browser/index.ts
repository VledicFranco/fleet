// A session's browser on the page (W-1, W-2, ADR-040): the live picture with its bar, taken over and handed back
// (BrowserView); its chip, its place beside a session's terminal and Lysica's in one piece (Pane); and its words for the
// map (words). Inside, in one direction: words.ts and input.ts (pure) ← useView.ts (who watches, over data's channel)
// ← BrowserView ← Pane.
export { BrowserView } from './BrowserView.tsx';
export { BrowserChip, HerBrowserButton, HerBrowserView, usePane, watchBrowser, type Pane } from './Pane.tsx';
export { useGoesDriven } from './spent.ts';
export { browsingLine, browsingOf } from './words.ts';
