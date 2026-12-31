# @fleet/protocol

The contract between Fleet's processes: what the node, the hub, the browser and the supervisor's MCP server send
each other. Level 0 of the architecture ([`architecture.md`](../../docs/standards/architecture.md)): it imports no
other package, and every other package builds on it. [`docs/spec.md`](../../docs/spec.md) describes it in prose;
when the two disagree, this package wins.

## Interface
- `@fleet/protocol` (`src/index.ts`):
  - the domain model (`src/model.ts`): `SessionInfo`, `AccountInfo`, `NodeInfo`, `Usage`, `FleetEvent`, `Suggestion`, `WrittenWith` (how far whoever wrote a record's words could be trusted, A-17), the task record (`TaskInfo`, with the event by which Lysica was told of its end, `toldIn`, and its `domain`, filled as the hub answers for the page and never stored, H-13; `DoneCheck`, `TASK_STATUSES`, `TASK_RESIDUALS`; RFC 002 A-4),
    `WorkdirItem`, a session's own git worktree (`SessionWorktree`) and what became of it when the session was removed
    (`WorktreeFate`, `WORKTREE_FATES`; N-7, ADR-025), the enums (`SessionState`, `GateKind`, `AccountStatus`, `SessionRole`, `SupervisorGrant`,
    `PERMISSION_MODES`) and `PROTOCOL_VERSION`. Each is a zod schema and the type of the same name;
  - the domains (`src/domains.ts`, A-14, ADR-021): the owner's file (`DomainsFile`, `Domain`, `DomainFolder`, `DomainId`) with
    every reason to refuse one, `folderKey` (how two folders are compared), `DEFAULT_DOMAIN`, what is shown of them
    (`DomainBrief`, `DomainsReport`), and the exit code that tells the hub's keeper a file was refused (`HUB_EXIT_REFUSED`, in
    `src/keeper.ts`);
  - the owner's time and place (`src/time-place.ts`, E-3): their file of schedules and weather thresholds (`TimePlace`, `Schedule`,
    `WeatherThreshold`) with every reason to refuse one;
  - the wire messages (`src/messages.ts`): `NodeToHub`, `HubToNode`, `BrowserToHub`, `HubToBrowser`, `FleetState`, the
    RPC table `RpcMethods` with `RpcParams`/`RpcResults`, `SpawnParams` and `TermSnapshot`, and how long the hub waits
    for a spawn or a forget that involves a worktree (`WORKTREE_SPAWN_MS`, `WORKTREE_FORGET_MS`);
  - what a receiver logs of a message it cannot read (`src/droplog.ts`): `DropLog`, used by all six;
  - what plugins show (`src/plugin.ts`, ADR-017): the six states everything on the canvas is in (`Tone`), a card
    (`CardDraft` as a plugin gives it, `PluginCard` as the page gets it) and its closed set of blocks (`CardBlock`,
    `CardItem`, `CardAction`), a connection (`PluginInstance`, `Health`, `WordsGrant`), the form that sets one up
    (`ConfigField`), a whole plugin (`PluginState`, `PluginInfo`; `HubToBrowser` carries them all as a page
    connects, then each one that changed) and Lysica's tools (`PluginTool`, `PluginToolAnswer`);
  - the owner's accounts outside Fleet as one list (`src/connections.ts`, E-5, ADR-031): `ConnectionInfo` with how each is
    reached (`ConnectionReach`, whose values of `by` only grow), `BrowserState` and `ConnectionList`;
  - the keeper channel (`src/keeper.ts`, ADR-006): `ToKeeper` and `FromKeeper`, the IPC messages between
    `fleet-keeper` and the hub or node it runs; `RELEASE_ID` (a release is a full commit sha) and `validRef`; what a
    release changes (`ReleaseChanges`, at most `RELEASE_SUBJECTS` subjects); the
    limits each side times the other by (`RELEASE_PREPARE_MS`, `RELEASE_ANSWER_MS`); a node's exit codes for its
    keeper (`NODE_EXIT_REFUSED`, `NODE_EXIT_HELD`); and `CLAUDE_CREDENTIAL_ENV`, never passed to what Fleet starts;
  - what happened outside Fleet and waits for a decision (`src/events.ts`, E-1, ADR-020): `NewOutsideEvent` as a source
    hands it over, `OutsideEvent` as listed and `WholeOutsideEvent` with its payload, `EventTriage` and its answer
    `TriagedEvent`, the queue (`OutsideEventList`, `EventSourceInfo`), the names (`EventSourceId`, `EventKind`,
    `EventRef`), `EVENT_LIMITS`, and how a `carded` event names its card (`CARDED_WHERE`: `card:<id>` or `board:<id>`). Not
    `FleetEvent`, the log of what Fleet did;
  - what is asked of the owner (`src/cards.ts`, H-9): `NewDecisionCard` as an asker hands it in (all that is missing refused at
    once), `DecisionCard` as the hub keeps it and sends it to every page (`cards` on connect, then `card`), `ReadCard` (a card
    read back, `GET /api/cards/:id`, with `forYou` for the supervisor's token alone: whether it is hers), `AskedCard` (what asking answers the supervisor), `CARD_READ_FIELDS` (what the owner answers by, besides the question), `DecisionOption`,
    `CardAsker`, `CardState`, `OutsideWords` and `CARD_LIMITS`; and what the hub logs of a card (`src/cardlog.ts`): `CARD_AUDITS`,
    `CARD_EVENTS`, `CARD_LOG`, which the page has words for;
  - the owner's standing rules (`src/rules.ts`, H-10): what one may cover and what none may (`RULE_KINDS`, `PROTECTED_KINDS`), the act a card names (`CardAct`), its
    limit (`RuleLimit`, all of it required; `RULES_PER_DAY` for all rules together), `StandingRule`, `RuleOffer`, `Rules`, what the supervisor hears (`DraftSaid`, `DoneUnderRule`) and `HeldCredential`; and what the
    hub logs of a rule and why one did not cover an act (`src/rulelog.ts`): `RULE_AUDITS`, `RULE_EVENTS`, `RULE_LOG`, `RULE_WHYS`;
  - the one reader of a number in a process's environment (`src/env.ts`): `numberEnv`, with the rule it must keep (`NumberRule`);
  - the one reader of a JSON file the owner wrote (`src/json.ts`): `readChecked`, its value as a schema takes it or every mistake with its line, in words that may quote the file (`what`, for whoever wrote it) and in words that never do (`plain`, for a log and for Lysica);
  - the frame codec, keys, names, what a session waits for and how a prompt it took is read, below;
  - which pictures Fleet keeps (`src/media.ts`): `PICTURE_TYPES` and `pictureType(bytes)`, the signature check the hub's
    media store and the supervisor's studio tools share (ADR-005), and so do the page, the hub and the node for an image of the owner's;
  - the owner's images for a session (`src/pictures.ts`, ADR-044): their bounds, what is said of one that cannot go, and how a prompt that has some is read (`withoutPictures`, `picturesText`);
  - what a node's sessions take (`src/resources.ts`, O-12): `ResourceReading`, its message `ResourcesMessage` and `NodeResources`;
  - what a computer is used for (`src/presence.ts`, E-11): the owner's file on it (`PresenceFile`), the message `PresenceMessage` with names from that file alone, and `programKey`, by which both sides say that two names are one program.
  - the owner's week (`src/measure.ts`, H-12): `Looked` and `LookReport` as a page sends them, `MeasuredWeek` and `Measured` as the hub answers;
  - what fails, in numbers (`src/observe.ts`, O-4): `Counted` and its `CountedDay` as the hub keeps and answers them, and what counts as a name (`countedName`: its form, and of a computer's failures the ones Fleet has); how the computers hold up (O-19): `FleetHealth` and its `HealthDay`, `KEY_SLOW_MS` and `KEYS_FEW`;
  - the workstream (`src/workstreams.ts`, A-21): `Workstream`, `WorkstreamEntry`, `WorkstreamSource`, `WaitsFor`, `WAIT_KINDS`, `ENTRY_KINDS`,
    `ADDED_KINDS`, the kinds a request may add, and `TODO_DOERS`, who does one that is a to-do (`todo`, A-13); it may wait for a source of outside events (`WaitsFor.on`, V-17); its `domain` groups and shows, and decides nothing (H-13);
  - the commander's persona (`src/persona.ts`, V-10, ADR-023): `Persona` (what the owner may set), `SavedPersona` (one of
    the owner's, over a built-in one), `PersonaChoice` and `PersonasInfo` (the personas to choose from, and which commands)
    and `PersonaInfo` (the one in force);
  - what of the supervisor's words and keys may be typed into a session, by what it shows (`src/hers.ts`, A-23, ADR-029): `Showing`,
    `supervisorKeysRefusal`, `supervisorPromptRefusal` and `supervisorWordsRefusal`, one table that the hub and the node both read;
  - workers that stand still and how the owner wants them managed (`src/idle.ts`, ADR-038): `StandingWorker`, `IdleList`, `WorkersPage`, the closed lists of steps and reasons, their limits;
  - what the supervisor's tools may tell her as trusted (`src/supervisor.ts`, A-3, ADR-024): `STATES_ONLY_TOOLS` (the fleet tools
    that answer states, counts and identifiers only, which the hub's gate counts as steering nothing), `asIdentifier` with
    `NAME_SHOWN_MAX` and `FOLDER_SHOWN_MAX` (the one guard on a session's name and folder there, and on an account's name and purpose), `withheldFor` (which character it withholds), `NAME_BY_SUPERVISOR` (the
    only name the hub lets her give a session), and `MCP_HEADER` with `MCP_STATES_ONLY` (how her MCP server tells the hub it answers states only); and,
    in `src/asks.ts`, `askedTool` (a question's tool as such an answer names it, by a closed list of Claude Code's own) and `NETWORK` (what stands for a tool where the sandbox asks about a website).
- `@fleet/protocol/browser` (`src/browser.ts`): the zod-free part, for the browser bundle: `encodeTermFrame`,
  `decodeTermFrame` (binary terminal frames: kind, session id, `seq`, UTF-8 payload), `KEYS`, `keysToData`, `typedKeys` (what of a terminal's input somebody typed: what xterm sends by itself, focus,
  the mouse and its answers to the program, taken out), `isTerminalAnswer` (whether it is such an answer, which the page does not send: H-20; a cursor in the first row, columns 2 to 16, has the bytes of F3 with a modifier and is taken for that key, so it is sent), `bracketedPaste` (which takes out the escape characters that could end the paste early), `chunkInput`, the rule of a
  vault or profile name (`VAULT_NAME`, `profileKey`), the form of a session's own branch (`WORKTREE_BRANCH`: the node makes it,
  removes a worktree only on one, and her status shows no other), and a note of Fleet's: how it opens (`NOTE_FROM_FLEET`, `NOTE_OPENING`; a mark
  anyone can type, so the page shows a prompt as Fleet's only by the hub's record, `sentBy`), how it quotes anyone's words (`quotedInNote`), and the first and last words of the ones that outside events wait (`EVENTS_NOTE`), that workers stand still (`IDLE_NOTE`) and that tasks ended (`TASKS_NOTE`); which ends the owner has yet to see (`endUnseen`, by `LAST_SEEN`: `src/told.ts`, with `EndedWork`, her words on them); what a session waits for (`promptRefusal`, `sameQuestion`, `askedTool`); and how a prompt it
  took is read (`src/prompts.ts`), one rule for the hub, which tells by it who sent a prompt, and the page, which tells by it
  which of the owner's messages arrived: `promptWords` (its words alone, without the marks Claude Code puts around a long paste
  and what prints as nothing), `promptMadeOf` (which of the prompts sent it is, one per line, the longest first, each once;
  of a prompt cut short, the last may be cut, in a mark too) and `visible` (a text without the characters that print as
  nothing, which memory and the hub drop before they keep someone's words), with how long the mark of one is remembered (`MARK_KEPT_MS`); what the hub logs of a decision card (`CARD_LOG`) and of a standing rule (`RULE_LOG`, `RULE_WHYS`); how a node's refusal for want of memory opens and which kind that is (`ROOM_OPENS`, `roomKind`, and `LEFT_OVER`,
  a check of Fleet's own that did not end); which computers a release leaves alone, as their owner updates them by hand (`byHand`); the command that removes a session's copy by hand, a folder as one word of it, or none (`shellWord`), with the one reason the page offers it for (`removeByHand`, `unconfirmedReason`, `UNCONFIRMED`). The page takes all else, the plugins' shapes too, with `import type`.

## Boundary
Plain data only: everything here is JSON-serializable or a byte layout. No I/O, no timers, no Node or DOM API, so the
same code runs in the node, the hub and the browser.

## Ports
None. A schema validates what a caller hands it; where the bytes come from is the caller's business.

## Domain
The vocabulary of the whole system: session states and their meaning, account status, roles, grants, the RPC methods
a hub may call on a node, and the versioned `hello` handshake (`PROTOCOL_VERSION`: the hub logs a computer that says
another one, and keeps its link). A plugin's shapes grow by optional
fields and only its blocks by new kinds, since an old page may meet a new hub: the page skips a block it does not know.

## Inside
Files with one reason to change each: `usage.ts` (how full an account's windows are now, and whether it may still be empty, on `model.ts`), `plan.ts` (whether an account is refused for its plan, by the words it was refused with, on `model.ts`), `idle.ts` (a worker that stands still, the steps for it) ← `cards.ts`; `names.ts` (names the owner gives, those the vault keeps for plugins, and the form of a session's own branch) ← `model.ts` (entities) ← `rules.ts` (a standing rule and its limit, on `rulelog.ts`) ← `cards.ts` (a decision card, as asked and as kept) and `domains.ts` (the shape of the owner's domains file) ← `messages.ts` (who
sends what) and `keeper.ts` (the keeper channel); `droplog.ts` (what a receiver's log says of a message it cannot read); `plugin.ts` (what plugins show, in `zod/v4` as the plugins are; the rest
is zod 3) ← `messages.ts` and `connections.ts` (the owner's accounts; on `domains.ts` and `names.ts` too); `media.ts` (picture types), `resources.ts` (memory and CPU readings), `presence.ts` (the programs and the memory the owner wants to hear of; it imports nothing) ← `messages.ts`, `workstreams.ts` (an objective and its timeline, on `events.ts`), `measure.ts` (time looked at Fleet, and a week in numbers), `observe.ts` (what failed and was refused, and how the computers hold up, by day), `events.ts` (outside events and their triage) ← `time-place.ts` (the shape of the owner's schedules and weather file, on `domains.ts` too), `persona.ts` (her persona's shape), `supervisor.ts` (the states-only list and the identifier guard; it imports nothing), `env.ts` (a number in the environment, a typo told and never taken; it imports nothing), `json.ts` (a JSON text with the line of everything in it, and checked against a shape; it imports nothing), `frames.ts` (the binary terminal frame), `keys.ts` (named keys to
terminal bytes, and which input is keys), `asks.ts` (what a session waits for), `told.ts` (what the owner has yet to hear of work that ended), `prompts.ts` (how a prompt a session took is read), `cardlog.ts` (what the hub logs of a decision card), `rulelog.ts` (the same of a standing rule), `room.ts` (how a node's refusal for want of memory opens, and its kind), `byhand.ts` (which computers a release leaves alone), `shell.ts` (the command that removes a session's copy by hand, and a folder as one word of it, or none), `words.ts` (Claude's words as they are written: how what comes is joined to what is there, and its bounds). `browser.ts` re-exports the zod-free `frames.ts`, `keys.ts`, `plan.ts`, `names.ts`, `asks.ts`, `prompts.ts`, `cardlog.ts`, `rulelog.ts`, `room.ts`, `byhand.ts`, `told.ts`, `shell.ts` and `words.ts`.

## Verification
`npm --workspace @fleet/protocol test`: frame round trips and key encoding (`frames.test.ts`), the browser door
staying zod-free (`browser.test.ts`), what is logged of a message nobody can read (`droplog.test.ts`), the name rules (`names.test.ts`), a number in the environment (`env.test.ts`), a file of the owner's and the line of each mistake in it (`json.test.ts`; its grammar case by case in the hub's `domains/file.test.ts`), the file of what a computer is used for, its message and when two names are one program (`presence.test.ts`), the identifier guard, the supervisor's name rule and the states-only list (`supervisor.test.ts`), what a session waits for and a question's tool as the status names it (`asks.test.ts`), how a prompt is read, long pastes and prompts cut short included (`prompts.test.ts`), the kinds of a refusal for want of memory (`room.test.ts`), what goes into a command to paste and what never does (`shell.test.ts`), picture signatures (`media.test.ts`), what an outside event and a decision about it may hold (`events.test.ts`), what a decision card must say (`cards.test.ts`), a node's
exit codes keeping their numbers (`keeper.test.ts`) and a session's worktree as nodes, hubs and pages of other releases
read it (`worktree.test.ts`). The shapes of `plugin.ts` are tested where they are used: by the kit's
`checkCards` (`packages/plugin-kit/src/kit.test.ts`) and every plugin's suite. `packages/e2e` exercises the messages end to
end.

## Observability
Nothing to observe: no state of its own and no I/O. A message that fails its schema is left out by its receiver, which logs it
through `DropLog`: its kind and the fields that are wrong, each once and 200 of one sender at most, never what stood in them. The six receivers are the hub (of a
computer, a page and fleet-keeper), the node (of the hub and fleet-keeper) and fleet-keeper (of the process it runs).

## Documentation
[`docs/spec.md`](../../docs/spec.md) (messages, routes, close codes). To change the contract: edit the
schema here, update `docs/spec.md` in the same commit, run `/auto-boundary protocol` first, and bump
`PROTOCOL_VERSION` when an old node could no longer talk to a new hub. The number closes no link: a release moves the hub first and
never a Windows computer, so versions differ there every day. It is what the hub's log names when such a computer dials in; a change
that an old node must not meet needs a rule of its own, such as the `worktrees` of its `hello`.
