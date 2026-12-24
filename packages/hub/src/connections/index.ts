// The door to the owner's accounts outside Fleet as one list (E-5, ADR-031): listed by domain and removed, whoever keeps
// each. Inside, in one direction: rules.ts (what may be written, how a browser stands) <- registry.ts (the list over the
// keepers) <- browser.ts (the keeper of accounts in a browser). The other keeper is the plugin host, which this folder never
// imports: it is handed in (api/features.ts).
export { Connections, without, type AccountKeeper, type Ended, type Kept } from './registry.ts';
export { BrowserAccounts, type BrowserFleet } from './browser.ts';
export { changedIn, noSecretIn, noSuchDomain, placeAsked, placed, type Place } from './rules.ts';
