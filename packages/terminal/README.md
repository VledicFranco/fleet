# @fleet/terminal

Terminals for Fleet, with nothing about Claude Code in them: start a program in a pseudo-terminal, keep an exact
server-side copy of its screen, and make sure that when it stops, everything it started stops too. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports no other Fleet package.

## Interface
`@fleet/terminal` (`src/index.ts`):
- **PTY port** (`src/pty.ts`): `PtySpawner`, `PtyProcess`, `PtyOptions`, `PtyExit`; the adapter `nodePtySpawner`;
  `stopPty(p, graceMs)` (SIGHUP, a grace period, then SIGKILL and the process tree; on Windows, closing the
  console stands for SIGHUP, and Windows tells `claude`'s children before it); `exitAfterKill(code)`,
  how a process that has just killed its PTYs exits without waiting for them.
- **Screen mirror** (`src/mirror.ts`): `TerminalMirror` numbers every output chunk (`seq`), keeps a bounded ring, feeds
  a headless xterm, and answers `snapshot()` (for a late joiner: screen plus the `seq` it covers), `screenText()`,
  `preview(lines)`, `onChunk(cb)`, `resize`, `flush`.
- **Process trees** (`src/proctree.ts`): `processTable`, `descendantsOf`, `treeOf`, `isAlive`, `commandOf`,
  `terminateTree(root, opts)` and `terminateKnown(list)`, which signal a remembered process only while the same pid
  still runs the same command line, and never Fleet itself, its ancestors or its process group.

## Boundary
Wraps three outside things and nothing else: `node-pty`, `@xterm/headless` (+ serialize addon) and `ps`. Callers see
the port types, never those libraries.

## Ports
`PtySpawner` is the port: the node gets `nodePtySpawner`, a test can hand in a fake. The process table is read from
`ps`; on Windows the cleanup helpers do nothing, so a process that left `claude`'s console outlives a stop. There the
adapter ends the process itself (`winkill.ts`): node-pty's `kill` refuses signals and gives no time to exit, so it
closes the console through node-pty's internals (the version is pinned; without them it falls back to node-pty's
`kill`, with no time to exit). Upgrade node-pty only after running `winkill.test.ts` on Windows: neither CI does.
Before Windows 11 24H2 closing a console blocks, so there a stop kills `claude` alone. Left in node-pty itself:
processes that end by themselves at the same moment can crash the node (its list of them has no lock); stops take
turns to avoid it, an exit nobody asked for cannot. It also builds the command line (`winargs.ts`, every argument
quoted the C runtime's way, a NUL refused) instead of trusting node-pty's quoting, so free text such as a session name
stays one argument.

## Domain
The rules of a clean stop (RFC O-7): hang up first, wait, then kill; end the process group and every descendant seen
before and after; trust a pid only together with its command line, because pids are reused.

## Inside
`pty.ts` (port and adapter), `winargs.ts` (Windows command lines), `winkill.ts` (ending a process on
Windows), `mirror.ts` (screen model), `proctree.ts` (process tables and termination). No folders: each file is one
concern.

## Verification
`npm --workspace @fleet/terminal test`: the mirror's snapshot and splice (`mirror.test.ts`), and process-tree
termination against real child processes from `fixtures/tree.mjs` (`proctree.test.ts`). On Windows only,
a stop and a kill against `fixtures/console.mjs` (`winkill.test.ts`). The e2e hygiene suite
(`packages/e2e/tests/hygiene.spec.ts`) checks the same rules through the node.

## Observability
It logs nothing itself; callers report what was ended (`session.orphan.reaped` and the node's log carry the pids).

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Stopping and cleanup». To support a new platform,
teach `processTable` to read it and add a test; to change how a stop escalates, change `stopPty` or
`terminateTree` and their tests together.
