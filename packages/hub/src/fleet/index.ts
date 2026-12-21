// The hub core's door: the Hub (registry, events and audit, node RPCs, rotation, the browsers' relay, the release desk)
// and its config, a note of Fleet's own into a session's empty prompt box (note.ts: release news, a decision card's
// answer), a prompt's words as a session's took them are matched (prompts.ts), the port fleet-keeper plugs into (ADR-006), and the Lysica keeper that keeps Lysica, the fleet's one
// supervisor, awake (ADR-008).
export { Hub } from './hub.ts';
export type { HubConfig } from './config.ts';
export { SupervisorBudget } from './budget.ts';
export { noteRefusal, typeNote, type Typed } from './note.ts';
export { promptWords } from './prompts.ts';
export { SUPERVISOR_RELEASES, type KeeperPort } from './releases.ts';
export { LysicaKeeper, LYSICA_ASLEEP, LYSICA_CURRENT, LYSICA_RETIRED, LYSICA_SUPERSEDING, LYSICA_TRUSTED, replacedSessions, type KeeperOptions, type KeeperStatus } from './keeper.ts';
