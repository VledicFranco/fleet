// The hub's digest door (A-17): what Lysica needs to go on after her context was reset, built from Fleet's records
// (digest.ts), and the port the owner's unanswered cards come through (H-9). Her computer asks for it over its link
// (fleet/hub.ts `digestFor`), her tool through api/digest.ts.
export { Digest, type Built } from './digest.ts';
export { NO_CARDS, type CardSource, type WaitingCard } from './records.ts';
export { waitingCards } from './tray.ts';
export { DIGEST_MAX } from './text.ts';
