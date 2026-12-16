// Which build of the UI this page is, against the one the hub serves now. A page left open through a release, or
// through a rebuild and restart of the hub (an installed app on a phone is never reloaded by anyone), would otherwise
// keep running the code before against the new hub. The id is the page's code by content (build.mjs): it is written
// into the bundle itself, so the code knows its build whichever page loaded it, and into dist/build.json, which the
// hub reads and sends as `hub.web`.
declare const __FLEET_PAGE_BUILD__: string | undefined;

/** This page's build id; null when not built by build.mjs (unit tests). */
export const PAGE_BUILD: string | null = typeof __FLEET_PAGE_BUILD__ === 'string' && /^[0-9a-f]{12}$/.test(__FLEET_PAGE_BUILD__) ? __FLEET_PAGE_BUILD__ : null;

/** The hub serves another build than this page's code (unknown on either side: never stale). */
export function staleBuild(page: string | null, hub: string | null | undefined): boolean {
  return !!page && !!hub && page !== hub;
}

/** Loads the hub's page, the owner's click: the service worker is asked to update first, so its shell is new too. */
export function reloadIntoHub(): void {
  const sw = 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : Promise.resolve(undefined);
  void sw.then((r) => r?.update()).catch(() => undefined).finally(() => location.reload());
}
