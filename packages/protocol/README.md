# @fleet/protocol

The contract between Fleet's processes: what the node, the hub, the browser and the supervisor's MCP server send
each other. Level 0 of the architecture ([`architecture.md`](../../docs/standards/architecture.md)): it imports no
other package, and every other package builds on it. [`docs/spec.md`](../../docs/spec.md) describes it in prose;
when the two disagree, this package wins.

## Interface
- `@fleet/protocol` (`src/index.ts`):
  - the domain model (`src/model.ts`): `SessionInfo`, `AccountInfo`, `NodeInfo`, `Usage`, `FleetEvent`, `Suggestion`, the task record (`TaskInfo`, `DoneCheck`, `TASK_STATUSES`, `TASK_RESIDUALS`; RFC 002 A-4),
    `WorkdirItem`, the enums (`SessionState`, `GateKind`, `AccountStatus`, `SessionRole`, `SupervisorGrant`,
    `PERMISSION_MODES`) and `PROTOCOL_VERSION`. Each is a zod schema and the type of the same name;
  - the wire messages (`src/messages.ts`): `NodeToHub`, `HubToNode`, `BrowserToHub`, `HubToBrowser`, `FleetState`, the
    RPC table `RpcMethods` with `RpcParams`/`RpcResults`, `SpawnParams` and `TermSnapshot`;
  - the keeper channel (`src/keeper.ts`, ADR-006): `ToKeeper` and `FromKeeper`, the IPC messages between
    `fleet-keeper` and the hub or node it runs; `RELEASE_ID` (a release is a full commit sha) and `validRef`; what a
    release changes (`ReleaseChanges`, at most `RELEASE_SUBJECTS` subjects); the
    limits each side times the other by (`RELEASE_PREPARE_MS`, `RELEASE_ANSWER_MS`); a node's exit codes for its
    keeper (`NODE_EXIT_REFUSED`, `NODE_EXIT_HELD`); and `CLAUDE_CREDENTIAL_ENV`, never passed to what Fleet starts;
  - what happened outside Fleet and waits for a decision (`src/events.ts`, E-1, ADR-020): `NewOutsideEvent` as a source
    hands it over, `OutsideEvent` as listed and `WholeOutsideEvent` with its payload, `EventTriage` and its answer
    `TriagedEvent`, the queue (`OutsideEventList`, `EventSourceInfo`), the names (`EventSourceId`, `EventKind`,
    `EventRef`) and `EVENT_LIMITS`. Not `FleetEvent`, the log of what Fleet did;
  - the frame codec and keys below;
  - which pictures Fleet keeps (`src/media.ts`): `PICTURE_TYPES` and `pictureType(bytes)`, the signature check the hub's
    media store and the supervisor's studio tools share (ADR-005).
- `@fleet/protocol/browser` (`src/browser.ts`): the zod-free part, for the browser bundle: `encodeTermFrame`,
  `decodeTermFrame` (binary terminal frames: kind, session id, `seq`, UTF-8 payload), `KEYS`, `keysToData`,
  `bracketedPaste` and `chunkInput`.

## Boundary
Plain data only: everything here is JSON-serializable or a byte layout. No I/O, no timers, no Node or DOM API, so the
same code runs in the node, the hub and the browser.

## Ports
None. A schema validates what a caller hands it; where the bytes come from is the caller's business.

## Domain
The vocabulary of the whole system: session states and their meaning, account status, roles, grants, the RPC methods
a hub may call on a node, and the versioned `hello` handshake (`PROTOCOL_VERSION`).

## Inside
Files with one reason to change each: `model.ts` (entities), `messages.ts` (who sends what), `keeper.ts` (the keeper
channel), `events.ts` (outside events and their triage), `media.ts` (picture types), `frames.ts` (the binary terminal frame), `keys.ts` (named keys to terminal bytes). `browser.ts` re-exports the two zod-free ones.

## Verification
`npm --workspace @fleet/protocol test`: frame round trips and key encoding (`frames.test.ts`), the browser door
staying zod-free (`browser.test.ts`), picture signatures (`media.test.ts`), what an outside event and a decision about it may hold (`events.test.ts`) and a node's exit codes keeping their
numbers (`keeper.test.ts`). Every message is exercised end to end by `packages/e2e`.

## Observability
Nothing to observe: no state and no I/O. Messages that fail their schema are dropped by the receiver, which logs it.

## Documentation
[`docs/spec.md`](../../docs/spec.md) (messages, routes, close codes). To change the contract: edit the
schema here, update `docs/spec.md` in the same commit, run `/auto-boundary protocol` first, and bump
`PROTOCOL_VERSION` when an old node could no longer talk to a new hub.
