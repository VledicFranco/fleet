// The plugins on the page (ADR-017): a card's inside on the canvas (Body.tsx: the plugin's own face from registry.ts, or
// the common Blocks.tsx), a card opened (CardPanel.tsx), the accounts and the form that connects one (Connections.tsx,
// Form.tsx), the way back from a provider's login (login.ts), and the buttons (act.ts). What of them waits and what is
// wrong is kit's (plugins.ts). The owner's accounts as one list by domain (E-5) are there too: a plugin's, and those in a
// browser (BrowserAccount.tsx), which useAccounts.ts reads. Inside, in one direction: act, form ← Blocks ← Body ← CardPanel;
// place ← switch ← AccountRow ← BrowserAccount ← Connections; PlaceFields ← Form ← Connections.
export { mend, openLink, press, pressOf } from './act.ts';
export { Body } from './Body.tsx';
export { CardPanel } from './CardPanel.tsx';
export { Connections } from './Connections.tsx';
export { finishLogin } from './login.ts';
