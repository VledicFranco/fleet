// Whether the hub is there for what the page sends by itself until it has an answer: a message (sent.ts), an image (pictures.ts).
import { wsManager } from './ws.ts';

export const TICK_MS = 250;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The hub is there, and a page just opened has heard from it which sessions there are. */
export const isThere = (): boolean => { const st = wsManager.getState(); return st.connected && st.loaded; };
