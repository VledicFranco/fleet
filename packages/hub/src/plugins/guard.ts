// Whose code runs now (ADR-017 §5). A plugin's error mostly comes back to whoever called it; one thrown where nobody waits
// (a listener, a forgotten promise) reaches the process, where it would stop the hub and every other connection with it.
// Every call into a plugin runs here, so such an error costs that call alone; what the plugin asks of the hub runs outside
// again, so a fault of the hub's own is never taken for a plugin's.
import { AsyncLocalStorage } from 'node:async_hooks';

/** Who is told of an error nobody waited for. `thrown`: it cut off what was running, so whoever waits for that may wait for ever. */
export type Stray = (e: unknown, thrown: boolean) => void;

const running = new AsyncLocalStorage<Stray | undefined>();

/** Runs a plugin's code; `stray` hears of what it, and all it leads to, throws at nobody. */
export const inPlugin = <T>(stray: Stray, work: () => T): T => running.run(stray, work);

/** Runs the hub's own code, also when a plugin's call led to it. */
export const inHub = <T>(work: () => T): T => running.run(undefined, work);

/** For the process's last resort: true when the error was a plugin's, which has been told; the hub goes on. */
export function strayed(e: unknown, thrown: boolean): boolean {
  const stray = running.getStore();
  if (!stray) return false;
  try { inHub(() => stray(e, thrown)); } catch { /* told, whatever comes of it */ }
  return true;
}
