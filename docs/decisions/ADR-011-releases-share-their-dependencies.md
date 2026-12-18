# ADR-011 · A release shares its dependencies' files with the release it is built from (hard links where no clone exists)

- **Status:** Accepted (2026-12-17, by the owner's goal, «fix the release test race … merged pushed to main»; the design
  by Lysica, open to the owner's veto).
- **Date:** 2026-12-17
- **Decided by:** the owner (the goal: fix the release test race and land it on `main`); the design by Lysica, the agent
  that fixed `packages/e2e/tests/release.spec.ts`. It amends ADR-006 Decision 1 («its dependencies (cloned when the
  lockfile is unchanged …)»).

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
- Nothing Fleet runs writes into a release's `node_modules` once it is built: the embedder downloads its model into
  `<hub data>/models` (`packages/hub/src/main.ts`, `FLEET_EMBED_CACHE`), the web build writes `packages/web/dist`, and
  `scripts/fix-node-pty.mjs` runs only as npm's postinstall, under `npm ci` on a fresh tree.

## Decision
1. A release's `node_modules` taken from a built release with the same lockfile shares that release's files: each file
   is a copy-on-write clone where the filesystem has one, else a hard link, else a copy. Folders are made anew (open
   while they are filled, then given their source's mode); symlinks are kept as they are.
2. Each shared file is made read-only (write permission removed for all) before the release is renamed into place. A
   hard link is the other release's file itself, so this makes both read-only: a write in place fails with `EACCES`
   instead of changing every release that shares the file. Deleting a release needs only its folders' write permission;
   a folder a package ships read-only is opened before it is deleted.
3. Taken from the source checkout, it stays a copy (copy-on-write where possible). A release never shares an inode with
   the checkout, so a session editing the checkout cannot change running code (ADR-006 Decision 1).

## Alternatives rejected
- **Keep full copies:** every release writes the whole tree; on a disk without clones the running hub and node stall.
- **Retry or lengthen the canary's health checks:** hides the stall instead of removing it; the hub still blocks.
- **A symlinked shared `node_modules`:** the workspace links (`node_modules/@fleet/*`) are relative to each release.
- **Shared files left writable:** one stray in-place write would change the rollback target too, silently.

## Consequences
- **What a rollback is protected against:** a write in place into a shared dependency file (open and write, append,
  truncate) by any process that is not root fails with `EACCES`, through any release that shares the file, so the
  release a rollback goes back to keeps its bytes. Replacing a file (write a new one, rename it over; delete it) changes
  only the release whose folder it is in, since folders are never shared. Editing the checkout changes no release.
- **What it is not protected against:** root, which ignores permissions; a process that gives the file its write
  permission back first (`chmod`), which is deliberate, not a stray write; and on Windows, where the keeper does not
  run (ADR-006). A rollback is a guard against a bad commit, not against someone on the owner's machine set on
  changing a release: that remains the owner's disk (ADR-006, Consequences).
- Deleting a release frees nothing shared with another, so gc is cheap.

**Wrong if:** on ext4, `stat -c '%i %a' <releases>/<a>/node_modules/<f> <releases>/<b>/node_modules/<f>` prints two
different inodes, or a mode with a write bit, for two releases with the same lockfile, the newer built while the older
was ready.
