// New session on a page without a browser, for its tests: the form, a hub that answers a start when the test lets it, and where the page went.
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { answered, calls, draw, hub, newPage, put } from '../page.testkit.ts';
import { NewSessionDialog } from './index.ts';

export const nodes = (online = true) => [{ id: 'n1', name: 'mini', online, roots: ['/w'] }] as unknown as NodeInfo[];
export const accounts: AccountInfo[] = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];
export type Given = Parameters<typeof NewSessionDialog>[0];
export type Form = Awaited<ReturnType<typeof open>>;
export const WORDS = 'Read the three reports, compare the prices and write me what to do.';

/** What the hub says to the start asked for last, once the test lets it. */
export let answer: (r: unknown) => Promise<void>;
/** The addresses the page went to. */
export const went: string[] = [];
/** A new page with nothing in it, before each test. */
export function newForm(): void {
  newPage();
  ui.close();
  dismissAll();
  for (const [path, r] of [['/api/workdirs', { items: [], dirs: [] }], ['/api/vault', { secrets: [] }], ['/api/vault/profiles', { profiles: [] }]] as const) hub.set(path, () => r);
  hub.set('/api/sessions', () => new Promise((yes, no) => { answer = (r) => { if (r instanceof Error) no(r); else yes(r); return answered(); }; }));
  went.length = 0;
  put('location', { get hash() { return went.at(-1) ?? '#/'; }, set hash(v: string) { went.push(v); }, protocol: 'http:', host: 'hub.test', replace: (v: string) => { went.push(v); } });
}
export const open = (over: Partial<Given> = {}) => draw(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: [], ...over }));
export const type = (p: Form, id: string, value: string) => p.fire(id, 'onChange', { target: { value } });
export const reads = (p: Form) => p.props('ns-prompt').value;
export const told = () => ui.get().toasts.map((t) => [t.tone, t.title, t.body]);
export const dismissAll = () => { for (const t of ui.get().toasts) ui.dismiss(t.id); };
/** The owner taps Undo in the toast that has one. */
export const undo = () => act(async () => { await ui.get().toasts.findLast((t) => t.undo)!.undo!(); });
/** What a browser's fetch throws when nothing came back. */
export const NOTHING = () => new TypeError('Failed to fetch');
/** What this browser would still have after the page is loaded again. */
export const stored = () => ['new-session', 'new-session.unsent'].map((box) => localStorage.getItem(`fleet.draft.${box}`)).filter(Boolean).join();
/** Ctrl+Enter in the form: the same as Start. */
export const start = (p: Form) => p.fire('ns-form', 'onSubmit', { preventDefault: () => undefined });
/** What the page asked the hub to start, oldest first. */
export const starts = () => calls.filter((c) => c.path === '/api/sessions').map((c) => c.body);
