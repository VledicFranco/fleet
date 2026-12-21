# ADR-019 · A Claude Code of a major version without recorded screens starts no session, and the node stays online

- **Status:** Proposed
- **Date:** 2026-12-19
- **Decided by:** the owner, when accepted; designed by an agent for roadmap task O-3

## Context
- Fleet reads Claude Code's screens to know a session's state (`packages/claude/src/classify.ts`) and presses keys on
  what it read: the folder-trust answer, `/usage`, prompts. The screens are no contract and change with releases.
- Recorded real screens: one version, 2.1.341. On 2.1.353 a new session first showed a setup screen Fleet had never
  seen, and it stayed "starting" until someone pressed Enter.
- The node only printed the version at its start, and Claude Code updates itself while the node runs.

## Decision
1. A major version is **known** once a version of it has the required screens recorded from a real run, which a test
   checks. A new minor or patch of a known one starts, with a line in the node's log.
2. On any other major version the node **stays online and refuses every start**: sessions, handoffs, logins and usage
   checks. The reason shows under «Needs you». Running sessions go on.
3. Sessions that would resume **wait**, saved as they were, and come back when Claude Code may run again. Tasks there
   wait too. Lysica does not: if another computer can take her she starts there at once, in a new conversation. This adds
   a second exception to [ADR-008](ADR-008-lysica-is-the-supervisor-and-always-awake.md), where only a computer offline for 2 minutes gives up her conversation.
4. The owner accepts a major version on one computer with `FLEET_CLAUDE_MAJORS`, without a Fleet release.
5. A version that **cannot be read blocks nothing**.
6. In a release's canary, sessions the block takes down fail it; sessions already waiting do not.

## Alternatives rejected
- **The node exits:** its keeper restarts or rolls it back for nothing, the computer reads as offline, and sessions that
  still run are cut.
- **Block every version without fixtures:** Claude Code releases every few days; Fleet would stop each time.
- **Warn only:** the first thing a misread screen gets may be a key press.
- **Block when the version cannot be read:** a slow computer at its start would drop every session it was to resume.
- **A button that accepts the version:** the owner could allow it from the phone, at the cost of a route, an RPC and a
  saved choice, for something that happens once per major version. Worth adding if it proves needed.

## Consequences
- A new major version stops new work on that computer until someone looks, even if its screens did not change.
- Drift inside a major version is not caught: a changed screen in a 2.x still shows only as a session that does not
  behave, until its real screen is recorded.
- If Claude Code updates to an unknown major version under running sessions, the next restart of the node (a Fleet
  release too, even rolled back) leaves them waiting.
- The only recorded version, 2.1.341, has excerpts of its screens, not whole ones; a new version needs whole ones.
- The setting lives in the node's environment, so accepting a version means restarting the node on that computer.

**Wrong if:** a session starts on a major version with neither recorded screens nor `FLEET_CLAUDE_MAJORS`, or a session
that was running before the block is not back after the version is accepted.
