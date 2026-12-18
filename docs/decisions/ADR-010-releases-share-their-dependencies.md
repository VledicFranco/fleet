# ADR-010 · A release shares its dependencies' files with the release it is built from (hard links where no clone exists)

- **Status:** Proposed
- **Date:** 2026-12-17
- **Decided by:** the agent that fixed `packages/e2e/tests/release.spec.ts`; amends ADR-006 Decision 1 («its
  dependencies (cloned when the lockfile is unchanged …)») once the owner accepts it.

## Context
- ADR-006 measured `node_modules` at 169 MB. With `@fleet/embed` it is 992 MB, 12 364 entries (`du -sh node_modules`;
  `onnxruntime-node` 548 MB, `onnxruntime-web` 141 MB).
- `fs.promises.cp(…, COPYFILE_FICLONE)` clones only where the filesystem has copy-on-write (btrfs, XFS, APFS). On ext4
  (WSL, GitHub's runners) every release wrote ~1 GB, and gc deleted as much.
- Under WSL that flush stalled the running hub and node: a hub's `INSERT INTO events` took 2.4 s to 6 s, its event loop
  once 32 s (in `jbd2_log_wait_commit` / `folio_wait_bit_common`, sampled from `/proc/<pid>/wchan`); a node's 10.8 s.
  A new hub missed its 5 s health check (`failed its canary: the new hub is not healthy: no answer within 5s`), a hub
  died of `database is locked` after its 5 s busy timeout, a node answered no ping within 2 s, and `release.spec.ts`
  failed on 4 of 4 runs. With the files hard-linked: no stall over 400 ms, and the file green on every run since.

## Decision
1. A release's `node_modules` taken from a built release with the same lockfile shares that release's files: each file
   is a copy-on-write clone where the filesystem has one, else a hard link, else a copy. Folders are made anew;
   symlinks are kept as they are.
2. Taken from the source checkout, it stays a copy (copy-on-write where possible). A release never shares an inode with
   the checkout, so a session editing the checkout cannot change running code (ADR-006 Decision 1).

## Alternatives rejected
- **Keep full copies:** every release writes the whole tree; on a disk without clones the running hub and node stall.
- **Retry or lengthen the canary's health checks:** hides the stall instead of removing it; the hub still blocks.
- **A symlinked shared `node_modules`:** the workspace links (`node_modules/@fleet/*`) are relative to each release.

## Consequences
- A write into a release's `node_modules` file in place would change every release that shares it. Nothing in Fleet
  writes there after the build; npm replaces packages rather than rewriting their files.
- Deleting a release frees nothing shared with another, so gc is cheap.

**Wrong if:** on ext4, `stat -c %i <releases>/<a>/node_modules/<f> <releases>/<b>/node_modules/<f>` prints two
different inodes for two releases with the same lockfile, the newer built while the older was ready.
