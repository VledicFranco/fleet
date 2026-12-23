# @fleet/terminal

Terminals for Fleet, with nothing about Claude Code in them: start a program in a pseudo-terminal, keep an exact
server-side copy of its screen, and make sure that when it stops, everything it started stops too. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports no other Fleet package.

## Interface
`@fleet/terminal` (`src/index.ts`):
- **PTY port** (`src/pty.ts`): `PtySpawner`, `PtyProcess`, `PtyOptions`, `PtyExit`; the adapter `nodePtySpawner`;
  `stopPty(p, graceMs)` (SIGHUP, a grace period, then SIGKILL and the process tree), which answers with the exit, or with null
  when the process still runs. On Windows the same calls close the terminal's console and end the process (`src/winstop.ts`).
- **Screen mirror** (`src/mirror.ts`): `TerminalMirror` numbers every output chunk (`seq`), feeds
  a headless xterm, and answers `snapshot()` (for a late joiner: screen plus the `seq` it covers), `screenText()`,
  `preview(lines)`, `drawn()` (the screen cell by cell, dim or inverse and in which colour, the cursor and whether the program shows it, and whether a frame is
  being drawn), `onChunk(cb)`, `resize`, `flush`.
- **Process trees** (`src/proctree.ts`): `processTable`, `descendantsOf`, `treeOf`, `treesOf` (several at once), `isAlive`,
  `terminateTree(root, opts)` and `terminateKnown(list)`, which signal a remembered process only while the same pid
  still runs the same command line, and never Fleet itself, its ancestors or its process group.

## Boundary
Wraps three outside things and nothing else: `node-pty`, `@xterm/headless` (+ serialize addon) and `ps`. Callers see
the port types, never those libraries.

## Ports
`PtySpawner` is the port: the node gets `nodePtySpawner`, a test can hand in a fake. The process table is read from
`ps`; on Windows the cleanup helpers do nothing. There node-pty takes no signal, and its insides are used, which is
why its version is pinned: how it ends a process (`winstop.ts`, `WindowsPty`), and how it loads its native part, so that each terminal gets a copy of
its own (`winnative.ts`, `Native`; beside the original in `node_modules`, found the same as it or written from it, and loaded by its whole path). An upgrade that moves them fails `winstop.test.ts` or
`winnative.test.ts`, on Linux too. On Windows the adapter builds the command line itself (`winargs.ts`,
every argument quoted the C runtime's way, a NUL refused) instead of trusting node-pty's quoting, so free text such as
a session name stays one argument.

## Domain
The rules of a clean stop (RFC O-7): hang up first, wait, then kill; end the process group and every descendant seen
before and after; trust a pid only together with its command line, because pids are reused. On Windows the system itself knows
who is in a terminal's console, so closing it ends those and nobody else, and a pid is trusted only while node-pty holds that
process open; what left the console lives on.

## Inside
`pty.ts` (port and adapter), `winargs.ts` (Windows command lines), `winstop.ts` (how a process ends on Windows), `winnative.ts`
(a native part for each terminal there, until node-pty has a stable version with its lock), `mirror.ts`
(screen model), `proctree.ts` (process tables and termination). No folders:
each file is one concern.

## Verification
`npm --workspace @fleet/terminal test`: the mirror's snapshot and splice (`mirror.test.ts`), and process-tree
termination against real child processes from `fixtures/tree.mjs` (`proctree.test.ts`). `winstop.test.ts` stops real processes in
real terminals on Windows, beside others that must live on, and on every system runs node-pty's own Windows code against a system
that is played. `winnative.test.ts` ends eight together, again and again, in a process of their own (`fixtures/together.mjs`, Windows only: before, it
crashed), and everywhere checks who gets which copy, and that the file loaded is the one compared. The e2e hygiene suite
(`packages/e2e/tests/hygiene.spec.ts`) checks the same rules through the node.

## Observability
It logs nothing itself; callers report what was ended (`session.orphan.reaped` and the node's log carry the pids).

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Stopping and cleanup». To support a new platform,
teach `processTable` to read it and add a test; to change how a stop escalates, change `stopPty` or
`terminateTree` and their tests together.
