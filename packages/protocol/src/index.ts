// @fleet/protocol's door: the contract between node, hub, browser and supervisor. Schemas and types (model,
// messages), what is asked of the owner (cards) and what they want to be asked no more (rules), what plugins show (plugin), the keeper channel (keeper), the binary terminal frame codec, key encoding, what a
// session waits for (asks), the one reader of a number in the environment (env) and of a file the owner wrote (json), how a prompt it took is read (prompts), which pictures Fleet keeps (media), workstreams, Lysica's persona (persona), and what the
// supervisor's tools may tell her as trusted (supervisor). The protocol is the source of truth for docs/spec.md.
export * from './model.ts';
export * from './messages.ts';
export * from './droplog.ts'; // what a receiver's log says of a message it cannot read
export * from './cards.ts'; // one question for the owner, whoever asks it, answered in one tap (H-9)
export * from './cardlog.ts'; // what the hub logs of one
export * from './rules.ts'; // the owner's yes to a kind of act, with its limit (H-10)
export * from './rulelog.ts'; // what the hub logs of one
export * from './plugin.ts';
export * from './connections.ts'; // the owner's accounts outside Fleet, whatever reaches each (E-5)
export * from './keeper.ts';
export * from './events.ts'; // what happened outside Fleet and waits for a decision (E-1, ADR-020)
export * from './domains.ts'; // the owner's lives, as they describe them in a file (A-14)
export * from './time-place.ts'; // the owner's schedules, place and weather thresholds, as they write them in a file (E-3)
export * from './env.ts'; // a number in a process's environment, a typo said and never taken
export { readChecked } from './json.ts'; // a file the owner wrote, checked against its shape, each mistake with its line
export * from './frames.ts';
export * from './view.ts'; // a session's browser as pictures, and the owner's hand in it (W-2)
export * from './keys.ts';
export * from './names.ts';
export * from './asks.ts';
export * from './words.ts'; // Claude's words while its turn runs (ADR-043)
export * from './hers.ts'; // what of the supervisor's words and keys may be typed, by what a session shows (A-23)
export * from './prompts.ts'; // a prompt a session took, read as words, as the hub and the page both match it
export * from './media.ts';
export * from './pictures.ts'; // the ones the owner sends a session (ADR-044)
export * from './measure.ts'; // the owner's week: time looked at Fleet, cards, acts done unasked (H-12)
export * from './observe.ts'; // what failed, was refused and which tools the supervisor used, counted by day (O-4)
export * from './resources.ts';
export * from './presence.ts'; // what the owner uses a computer for: the programs they listed, and memory that runs short (E-11)
export * from './byhand.ts'; // which computers a release leaves alone
export * from './room.ts'; // which kind of refusal a node's words for no room are (O-12)
export * from './shell.ts'; // the command that removes a session's copy by hand, and a folder as one word of it (N-7)
export * from './workstreams.ts'; // an objective with a timeline, a next step and an end (A-21)
export * from './persona.ts';
export * from './idle.ts'; // workers that stand still, what she may decide of one, and how the owner wants it (ADR-038)
export * from './told.ts'; // what the owner has yet to hear of ended work (A-25)
export { USAGE_LASTS, usageNow, usageSpent } from './usage.ts';
export { accountRefused, planRefused } from './plan.ts';
export * from './supervisor.ts'; // the tools that answer states only, the guard on the names and folders they show, the header her MCP says so by (A-3)
