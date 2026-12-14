// Which release this page's code is (ADR-006): fleet-keeper stamps each release's web build with its commit, and the
// page compares it with the release the hub says it runs. An app left open through a release (a phone's installed app
// is never reloaded by anyone) would otherwise keep running the release before's page against the new hub.
declare const __FLEET_RELEASE__: string | undefined;

/** The release this page was built from; null: the source checkout (`npm run build:web`, no keeper). */
export const BUILT_FOR: string | null = typeof __FLEET_RELEASE__ === 'string' && __FLEET_RELEASE__ !== '' ? __FLEET_RELEASE__ : null;

/** The hub runs another release than this page's code (`hubRelease` undefined: not known yet). */
export function staleBuild(builtFor: string | null, hubRelease: string | null | undefined): boolean {
  return hubRelease !== undefined && hubRelease !== builtFor;
}

const TRIED = 'fleet.reloadedFor';

/**
 * Whether the page may reload on its own (only while hidden, so nothing half-typed is lost): once per release it
 * reloads into (`tried`), so a page that still loads old code never reloads in a loop.
 */
export function reloadOnItsOwn(builtFor: string | null, hubRelease: string | null | undefined, tried: string | null): boolean {
  return staleBuild(builtFor, hubRelease) && tried !== (hubRelease ?? 'source');
}

/** Loads the hub's page: the service worker is asked to update first, so its shell is the new release's too. */
export function reloadIntoHub(hubRelease: string | null): void {
  try { sessionStorage.setItem(TRIED, hubRelease ?? 'source'); } catch { /* private mode: no guard needed for a click */ }
  const reload = () => location.reload();
  const sw = 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : Promise.resolve(undefined);
  void sw.then((r) => r?.update()).catch(() => undefined).finally(reload);
}

/** The release this page last reloaded into on its own, this tab. */
export function reloadTried(): string | null {
  try { return sessionStorage.getItem(TRIED); } catch { return null; }
}
