# ADR-025 · Removing a session removes its worktree only when nothing would be lost

- **Status:** Accepted (2026-12-22, by the owner, «yes to all», to a list that asked «Accept design decisions ADR-020 to 023 and 025, but connect no outside webhook until A-2 is enforced»)
- **Before that:** accepted on 2026-12-20, on the owner's «yes» that day to the say-back of N-7's port plan. The say-back laid out
  the plan's Q2 (the files git ignores) as: «(a) Any ignored file keeps the worktree. (b) Only folders that can be rebuilt
  are deleted: node_modules, .venv, \_\_pycache\_\_, dist, build, target. (c) All ignored files are deleted, git's default.
  I recommend (b). Wrong if: a session keeps hand-made files in one of those folders.», and said «"yes" accepts all
  eight items with each recommendation». So AC-3 as the issue writes it (Q1) and rule (b) (Q2, decision 1) are the
  owner's. The say-back did not mention #216's «Must not change: … one writer per folder for tasks», so that boundary
  holds (Consequences). Neither yes says that the owner read this record, and that of 2026-12-22 answers neither question of decision card N-7-OD (Consequences).
- **Date:** 2026-12-20; amended 2026-12-21 (links, the removal's phases, a detached main checkout, rule (b) built in from
  the say-back, the task-folder boundary kept; then files git is told not to check, links looked for at the decision,
  updates that wait for a removal, and what Fleet does not look at: a detached HEAD's commits, Claude Code's local settings;
  then how git past its limit is ended on Windows, the hand removal of a worktree kept for what git ignores, what Fleet
  deleted before git refused, and the Reuse test; then a worktree on record before its decision reads anything, git's
  start read on the clock its children are, and what is not guarded between Fleet's last look and git's remove; then
  the task-folder boundary for a folder inside or around a task's, the hidden files and, on Windows, the links read
  again once Fleet has deleted, each pid checked again just before its signal, and a `partly` at the next start that
  says git may have gone on; then a refusal told twice, git's line for the owner alone, the removal held beside an
  active task as the making is, and the wait for git to end counted from when it was told; then decision card N-7-OD,
  the owner's two open questions, in «Consequences»; then no task filed where a worktree is being removed, and the hub's
  own refusals beside a task told twice, neither with git's folders for the supervisor; then the settings
  a repository may bring, decision 10 (2026-12-22): first a list of those that name a command, now one of those that do not;
  then a stop on Windows, which ends claude since N-14 (2026-12-23), in «Consequences»)
- **Decided by:** the owner (AC-3 of #216, and rule (b), by their «yes» to the say-back); the guards, the answer's shape
  and the event by the agent that planned the port and its two critics, and the reviews that amended it.

## Context
- N-7 (#216), AC-3: «When the session is removed and its worktree is clean and merged, the node shall remove the
  worktree; otherwise it shall keep it and say so» (`node tools/roadmap/roadmap.mjs show N-7`).
- The draft branch (PR #247) said the opposite: «Fleet never deletes a worktree a session ran in»
  (`git show 752975fb:docs/spec.md`, «A session's own worktree»).
- `git worktree remove` without `--force` refuses a worktree with changed or untracked files, and does not look at
  ignored ones: `check_clean_worktree` runs `status --porcelain --ignore-submodules=none`. It deletes the files first and
  unregisters the worktree even when that delete failed partway («continue on even if ret is non-zero, there's no going
  back», `remove_worktree`). Both from git's source, `builtin/worktree.c`; the second not run.
- Git for Windows (2.36.1, the owner's) deletes through a directory junction as if it were a folder of the worktree. Run
  on that computer: a worktree whose only other content was an ignored `node_modules/` holding a junction to a folder
  outside it; `git worktree remove` exited 0 and the outside folder's file was gone. A tracked folder swapped for a
  junction to a copy just like it shows nothing in `git status` there either. npm makes such junctions (`npm link`, a
  `file:../other` dependency), pnpm too. Node's `lstat` and `readdir` read a junction as a link, and `fs.rm` takes the
  link away and leaves what it leads to (run there). Git elsewhere uses `lstat` and follows no link.
- `git branch -d` deletes a branch only when it is merged into `HEAD` (a `fleet/` branch has no upstream), so a commit
  never loses its last branch through it.
- A squash or a rebase merge leaves a branch's commits out of the target's history; Fleet's own repository merges that way
  (`git show --no-patch 1352ffca`, «(#342)»). By ancestry alone, most worktrees whose work was merged would stay.
- A session that ran `npm ci` leaves `node_modules`, which git ignores. If any ignored file kept the worktree, most
  JavaScript worktrees would stay, each with a warning for the owner to read and a folder to clean by hand.
- Every stop of a node on Windows is a kill (`packages/node/src/link/outbox.ts`, its header), so a removal under way can be
  cut short at any moment there. The hub waits 30 s for an RPC unless told otherwise
  (`packages/hub/src/fleet/hub.ts`, `rpc`). The branch's own limits added up to 145 s for a forget that waited for git.
- `git merge-tree --write-tree` needs git 2.38; the owner's Windows computer has 2.36.1 (`git --version`).
- Windows keeps a dead parent's pid in its children (run on the owner's computer: a reading of every process listed one
  whose parent was a git that had already ended), and pids are given again (not run). `taskkill /T` walks parent pids
  (whether it also compares start times was not found), and Git for Windows' `git.exe` starts the real git, which
  starts the rest (run there: two processes under each git, a third under those), so ending git takes more than its pid.

## Decision
1. **Two guards decide what may be lost, and nothing else does.** The folder goes only when `git status` shows nothing
   changed, nothing new, and nothing ignored but whole folders, at any depth, named `node_modules`, `.venv`,
   `__pycache__`, `dist`, `build` or `target` (rule (b), the owner's: what one command rebuilds), and only through
   `git worktree remove` without `--force`, and only when git is told to check every file of it that is on disk (none is
   `assume-unchanged` or `skip-worktree`: neither `git status` nor git's own check looks at such a file). The branch
   goes only through `git branch -d`, and only when the main checkout is on a branch. So nothing outside a commit is
   deleted but those folders, and no commit loses its last branch.
   **Nothing is deleted through a link.** Those folders are deleted by Fleet, before git runs, without following a link
   (a link in them is taken away, never what it leads to); a link on the way to one of them keeps the worktree; on
   Windows, where git deletes through a junction, any link left in the worktree keeps it. Links are looked for at the
   decision, so the answer already says so, and again just before anything is deleted. Then the status and the files
   git is told not to check are read again, nothing git ignores may be left when git runs, and on Windows no link
   anywhere in it (one put in place of a tracked folder while Fleet deleted shows in no status there).
   **The six names are the rule, built in** (`REBUILDABLE`, `packages/node/src/workdirs/worktree-rules.ts`): matched whole
   and as written (a file named `dist`, a folder `my-build` or `Node_Modules` keeps the worktree), and no setting widens
   or narrows them. The Reuse test asks for autonomy rules as configuration; these six are no person's or account's,
   so they are code until someone else's Fleet needs others (Law 3). Whether that stands is the owner's to confirm
   (decision card N-7-OD, «Consequences»); the file is the owner's to change (`OWNER_ONLY`, `tools/ops/autonomy.mjs`).
2. **Merged** means, checked against the branch checked out in the repository's main checkout (its `HEAD`): the branch never
   moved; its last commit is in `HEAD`'s history; or every file the branch changed stands in `HEAD` as the branch left it
   (a squash or a rebase merge, found with two plain `git diff --name-only`). In the third case the worktree goes and the
   branch stays, since `-d` would refuse it. Anything else keeps the worktree; the reason says Fleet could not confirm
   that its work reached that branch (a squash merge whose files the branch changed again since reads like work never
   merged) and gives the command to remove it by hand once it has.
3. **It also stays** when it is not where Fleet makes worktrees (`<repo>/.claude/worktrees/<name>` on `fleet/<name>`,
   inside the node's roots, links resolved), another session on that node runs in it, the session's own claude still runs,
   it is off its branch, or git does not answer in time. Each reason is in Fleet's words; git's own line, where it adds one,
   is cut to 200 characters.
4. **The forget answers at the decision; the removal reports as an event.** The node decides with git calls that only
   read, under one limit of 45 s, inside the hub's wait for such a forget (`WORKTREE_FORGET_MS`, 60 s), and answers
   `removing` or `kept`. Git then removes it, under no time limit, and Fleet never stops that git; a spawn never waits
   for a removal (git's own locks keep each worktree's entry and branch apart), and a node update waits for every one
   from the moment its session is removed until it is said (its stop would cut it short). The event `session.worktree` says
   `removed`, `partly` or `kept`, once for each removed session that had a worktree, however it went (the Remove button,
   the supervisor, the removal of its account), through the node's queue of events. That event is the
   record; the hub's audit of the forget names what the session had, and a forget the node failed is audited too.
5. **`partly` is said, never hidden:** git deleted part of the folder and gave up, or the node stopped while it was being
   removed. Each removed session's worktree is noted in `removing.json` in the node's data dir as the session is removed,
   before its decision reads anything (`deciding`), marked again before the forget is answered (`decided`) and just
   before anything is deleted (`removing`), so a node killed before anything is deleted, while it
   decides too, says at its next start that it stays (`kept`), and one killed later says `partly` or `removed`. Git
   runs apart from the node and may go on removing, so a `partly` said then names only where what is left, if
   anything, is, and that its branch stays.
6. **A removal can be undone from its event:** `git branch <branch> <tip>`, then `git worktree add <path> <branch>`; the
   rebuildable folders come back by their own command.
7. **The supervisor removes as anyone does.** With drive she may remove a session that has a worktree, as any other; the
   node adds no rule keyed on who asked.
8. **A git ended at its limit, or by the node's stop, takes with it what it started, and nothing else.** Its process group
   outside Windows. On Windows every process is read (the node's own reader, `resources/windows.ts`), git is ended
   through Node's handle on it, every process is read again, and each process reached from git by parent pid that
   started at or after git and its parent (`startedBy` in `workdirs/git.ts`) is ended by its own pid, only if the
   second reading lists it with the same start and parent (`stillTheSame`): one that ended in between may have given
   its pid to another. Never `taskkill /T`. Git's start is its own in
   that reading, on the clock its children's are; the node's time of the spawn counts only once git is no longer listed.
   A reading that fails, or a git that ended meanwhile, ends nothing more: what it left may run on, and the caller hears
   that git may still write. The caller waits 5 s for git to end (`END_MS`), counted from when git was told to, so a
   first reading that takes long (a cold PowerShell on a busy computer, up to its own 5 s) does not leave a half-made
   worktree behind as if git had not ended.
9. **A refusal to make a worktree is told twice.** For anyone, in Fleet's words: the reason, the folder the caller gave
   and Fleet's branch, and where git refused, that git's own words are on the owner's page. For the owner, the same
   with git's own line, cut to 200 characters, and the folders it is about (the node's `rpc.result` `ownerError`; the hub
   gives it to the owner's credentials alone). A repository can make git say anything (a file's name in a failed
   checkout, a `.git` file's gitdir), and `fleet_spawn`'s answers count as Fleet's own words in Lysica's conversation
   (ADR-024): she reads only the first, and her refused try is on the
   owner's timeline (`audit.spawn` with `failed`), which her token reads without that line (`GET /api/audit`,
   `GET /api/fleet`). The hub's own refusals beside an active task are told the same two ways: the repository is a path
   git derived, so she reads the task's number and the folder she gave, and the owner the folders.
10. **The settings a repository itself defines are allow-listed.** A folder can arrive with its `.git` (an unpacked archive,
   a synced folder; a clone carries no `.git/config`), and git runs what that names as the node's user, before anyone has
   answered Claude Code's question whether the folder is trusted. This decision first listed the settings that name a
   command. Three reviews in a row found one more way each (`alias.remote-<word>`, `fetch.bundleURI`, a relative include in
   `config.worktree`), so the list is of the harmless ones, and what is not known is refused. A worktree is made, and a
   removal goes ahead, only when every setting of the scopes `local` and `worktree` is on it, with a value of the shape
   given there (`workdirs/repo-settings.ts`, `HARMLESS`). Every `include` and `includeIf` refuses, whether or not its
   file is there. A refusal is in fixed words; the setting's name, which the repository chose, and what to do are the owner's
   alone, and a kept worktree's reason, which has no words for the owner alone, leaves the name out. What the user's or
   the system's settings name stays allowed.

   | On the list | Written by | Why it runs nothing |
   |---|---|---|
   | `core.repositoryFormatVersion` 0 or 1; `core.fileMode`, `bare`, `ignoreCase`, `precomposeUnicode`, `symlinks`, `logAllRefUpdates`; `extensions.objectFormat`, `refStorage` (the bare name) | git init, clone | yes or no, or one of a few words |
   | `core.sparseCheckout`, `sparseCheckoutCone`, `index.sparse`, `extensions.worktreeConfig`, `relativeWorktrees` | sparse-checkout, worktree | yes or no |
   | `core.autocrlf`, `core.eol` | people | a few words: line ends |
   | `user.name`, `user.email` | people | text git copies |
   | `remote.*.url`, `pushurl` as `https://`, `http://`, `ssh://` or `host:path`; `remote.*.fetch`, `tagOpt` | clone, remote, gh | those addresses name no helper: `ext::<command>`, `<word>::x`, `<word>://x`, a path and a host that starts with a dash (after `https://` too) refuse |
   | `branch.*.remote`, `pushRemote` (`.`, a name, or such an address), `merge`, `rebase` | branch, push -u, gh | a remote's name, a ref, a word; git takes a name it does not know for a folder, so one that starts with `/` or `.`, or holds `..`, refuses |
   | `remote.*.gh-resolved`, `branch.*.gh-merge-base`, `vscode-merge-base` | gh, VS Code | git does not know them |
   | `branch.*.github-pr-owner-number` (`owner#repository#number`), `github-pr-base-branch` (`owner#repository#branch`), `remote.*.github-pr-remote` (`true`) | VS Code's GitHub Pull Requests extension | git does not know them |
   | `core.hooksPath` (husky), `core.fsmonitor` | husky, people | **they do name commands**: every git Fleet runs, and what it starts, gets others by `-c`; a test plants both |

   Source: git's own documentation, git-scm.com/docs/git-config (`Documentation/config/*.adoc` of git's source, read
   2026-12-22), the extension's (microsoft/vscode-pull-request-github at `0f80c742`, `src/github/pullRequestGitHelper.ts`),
   and the names of the settings in the owner's 15 repositories on this computer, all of which pass.

   **The look comes first and runs nothing.** `git --no-pager config --list --show-scope --no-includes -z` is the first git
   Fleet runs in a repository, before any that reads an object. Traced (`strace`, git 2.34.1, 2.39.5 and 2.55.0) in a
   repository with an alias named `config`, a pager, a file watcher, a hook, a promisor remote and includes planted: one
   program, git itself, and no included file opened (without `--no-pager` git opens them, to look for a pager's name). A
   listing with no `local` setting counts as not looked at, and refuses or keeps: where git takes the folder for no repository
   (an extension it does not know, another user's folder) it lists the user's settings alone and exits 0. Apple's git
   (2.54.0, with Xcode) lists a file of its own under the scope `unknown`: where one has that scope, the look is made again with
   `GIT_CONFIG_NOSYSTEM=1`, which leaves out that file and the system's and none of the repository's, and that listing decides. (Another user's folder that only
   the system's `safe.directory` trusts has no `local` setting in it, and is refused as before.) The look
   is made again just before the checkout, before a failed start is taken back, before each status of a removal, before git's own
   remove and before its branch delete, in the main checkout and, once there is one, in the worktree.
   **What was looked at is what the new worktree sees:** `.git/config` is shared, and git copies the main checkout's
   `config.worktree` (`builtin/worktree.c`, `copy_filtered_worktree_config`). No include is left to lead elsewhere from the
   copy, and nothing on the list is a path read from the settings file's folder or the worktree but `core.hooksPath`, which
   `-c` overrides. A `.gitattributes` can ask only for a filter the user's or the system's settings define.
   **A second lock, should the first miss one:** no hook scripts, no file watcher, a random `GIT_ALLOW_PROTOCOL` for each call
   (any fixed word, the empty one too, is a transport the repository could define), `GIT_NO_LAZY_FETCH=1`, an empty
   `fetch.bundleURI`, and `--ignore-submodules=dirty`, since a submodule has settings of its own that nobody looked at.
   With settings from the list, Fleet's git calls for a worktree made and removed started no program but git (the same
   trace, on those three versions; no filter of the user's was set).

## Alternatives rejected
- **Turning the repository's filters off with `-c` instead of refusing:** a file they should have written is then wrong in
  the worktree without a word, and only filters already known by name can be turned off. **A list of the settings that name
  a command** (the first rounds): each git version adds some, and each review found one more. **Asking the owner first:** the
  trust question is Claude Code's, asked once the session runs in the folder, and the checkout comes before it.
- **Letting `core.sshCommand` or a credential helper through where no Git LFS file is:** only the repository's own files say
  so, and those are what is not trusted.
- **Never delete** (the draft branch): AC-3 asks the opposite, and every session would leave a folder and a branch to
  clean by hand, which is the owner's screen time.
- **Every ignored file goes, git's own rule** (the plan's Q2 option c): it deletes a `.env` or a report under `tmp/` that
  is in no commit, for good.
- **Any ignored file keeps the worktree** (Q2 option a): a worktree where `npm ci` ran would stay, each with a warning for
  the owner to read and a folder to clean by hand.
- **Rule (b) as a setting of the node's** (`FLEET_WORKTREE_REBUILDABLE`, an earlier round of this record, written while the
  owner's answer to Q2 was not quoted here): once the answer is (b), a setting nobody asked for is one more thing to keep
  and to get wrong (Law 3).
- **One refusal for everybody, git's line in it** (the first rounds): it put words a repository wrote into the answer of
  a tool whose words Lysica trusts. **The hub cutting git's line out for the supervisor:** only the node knows which words
  are git's, so the node tells them apart.
- **Killing git before the first reading on Windows:** Node closes its handle on git once git exits, so git's pid may be
  another's by the reading and git's start could not be read; the wait counts from the signal instead.
- **Removing a worktree session beside an active task let through** (an earlier round of this record): removing writes in
  that repository what making writes (`.claude/worktrees/<name>`, git's entry, a `fleet/` branch), so letting it through
  loosens #216's boundary as the next item would, and only the owner can.
- **A worktree spawn let in beside an active task** (an earlier round's decision 7: the `.gitignore` in
  `.claude/worktrees`, the entry under `.git/worktrees` and the `fleet/` branch counted as no writer): it loosens #216's
  «Must not change: … one writer per folder for tasks», which the say-back did not ask about. Only the owner can loosen it.
- **Letting git delete the folders one command rebuilds:** on Windows it follows a junction in them out of the worktree.
- **Keeping the worktree whenever a link is in those folders:** pnpm puts links in every `node_modules`, so most of those
  worktrees would stay; Fleet takes the links away themselves instead.
- **One forget that waits for the whole removal:** no wait the hub holds covers git's worst case (145 s on the draft's
  limits), and a forget cut short left no record of what became of the worktree.
- **The merge check by `git merge-tree --write-tree`:** it needs git 2.38.
- **`taskkill /PID <git> /T`** (an earlier round): it can end a process git never started, one that names git's pid as a
  dead parent's. **A Job Object** would hold exactly git's processes, but Node cannot start a process in one, and
  joining it after the start misses what git started first.
- **Keep every branch:** a merged `fleet/` branch for each session clutters the owner's repository, and `-d` already
  refuses any branch whose commits `HEAD` lacks.
- **A supervisor's forget keeps the worktree:** the node never sees who asked (`session.forget` carries only the session's
  id), a rule on request data breaks «who may do what is decided by credentials», and decision 1 already means a removal
  loses nothing.
- **Look at every process the session left, not only its claude:** whether the node keeps an exited session's processes on
  record is not checked; a process that holds a file makes git fail, which is `partly`, with nothing lost.
- **Record the branch a worktree was made from and count a merge into it:** an untouched worktree already goes, and one
  whose commits reached only that other branch stays, with the command to remove it by hand.

## Consequences
- Clean, merged worktrees go with their sessions; any other stays, and the owner reads why on the page and in the timeline
  (a copy that stays reads as a warning there).
- A worktree where `npm ci` ran goes with its session once it is clean and merged, its `node_modules` with it. A file
  made by hand inside one of the six folders, in a clean, merged worktree, is deleted with it (the say-back's own «Wrong
  if»).
- One writer per folder for tasks holds: while a task is active, a spawn with `worktree: true` is refused with 409 into
  its folder, as any spawn there is, and also where the folder asked for or the main checkout of the repository the
  worktree would be made in lies in the task's folder or holds it (making a worktree writes in that repository:
  `.claude/worktrees`, git's entry and branch). The hub asks the computer for that repository first (`workdirs.resolve`
  with `repository`), so such a spawn costs one more round trip while a task is active there. A spawn without a
  worktree from another folder is not refused, as before.
- Removing a worktree session is held back by the same rule while a task is active: its forget, and its account's
  removal, are refused with 409 where the worktree or its repository lies in the task's folder or holds it, naming the
  task, and the session stays; Remove works once the task ends. The node is not asked, so nothing of the worktree
  changes meanwhile. The other way round, no task is filed there while a worktree is being removed: 409 from the ask until
  its `session.worktree` (an hour at most, since that event can be lost: below). Letting such a removal through is the owner's to
  decide (#216's boundary is theirs).
- A refusal git gave with its own line reads, for Lysica, «git's own words are on the owner's page»: she can say a
  start failed and in which folder, not why; the owner reads why in the form or on the timeline.
- A worktree with a link where deleting could pass through it stays, with the link named (on Windows any link in it but
  inside the six folders).
- A session whose stop failed is not exited and cannot be removed: its worktree goes only once its claude has ended. Until
  N-14 that was every stop on Windows.
- A Remove can take up to 45 s while git reads a slow disk.
- Claude Code writes `.claude/settings.local.json` on a «Yes, and don't ask again» and adds
  `**/.claude/settings.local.json` to the global git excludes the first time; since v2.1.211 it writes the file at the
  main checkout's root in a git repository, a worktree included, but on Windows in the session's own folder, so inside
  the worktree (code.claude.com/docs/en/settings, «Where Claude Code keeps the local file in a git repository», read
  2026-12-21; not run). There such a worktree stays: git ignores that file, and it is none of the six folders of
  decision 1. Whether it may go with a clean, merged worktree is the owner's (rule (b) is theirs: card N-7-OD below);
  until then the owner removes such a worktree by hand, from a terminal, as the reason says: those files first, then
  `git worktree remove <path>` (git would delete them itself, and on Windows through a junction among them). Follow-up
  owed, not built: a copy that stays raises one decision card (what stays, why, «delete anyway: loses X» or «keep», the
  undo by its tip), whose answer can become a rule, so no copy needs a terminal; it waits for the owner to put it on the
  roadmap.
- **Decision card N-7-OD, open: two questions only the owner answers** (rule (b) is theirs; agents built neither).
  1. *What:* let `.claude/settings.local.json` go with a clean, merged worktree, matched as that exact path at any
     depth. *Why:* on Windows Claude Code writes it inside the worktree (above), so until this is answered most of the
     owner's Windows worktrees stay and each needs a terminal. *Options:* (A) yes; (B) no: such a worktree stays, as
     now. *Cost:* A loses that worktree's local permission answers («Yes, and don't ask again»); B costs a terminal for
     each such worktree. *Recommendation:* A: they answer for a folder that is going. *Undo:* the prompts are answered
     again in the next session there; the rule is one entry taken out of `worktree-rules.ts`. *Wrong if:* the owner
     relies on a worktree's local permissions after its session is removed.
  2. *What:* keep the six names of decision 1 in code. *Why:* the Reuse test asks for autonomy rules as configuration.
     *Options:* (A) yes, until a second Fleet needs others (Law 3); (B) a setting of the node's (rejected above; the
     owner may overrule). *Cost:* A: a second Fleet cannot add a name without a code change; B: one more setting to read
     and guard. *Recommendation:* A. *Undo:* one entry in `REBUILDABLE` (an owner change: the file is on `OWNER_ONLY`).
     *Wrong if:* the owner wants another name (`.next`, `coverage`) now.
  The answers go into this record's Status line; a yes to 1 is a commit of its own.
- Fleet deletes the six folders before `git worktree remove` runs, so a worktree git then refuses for a reason Fleet does
  not look for (a locked one, one with a submodule) stays without them, and its reason names them.
- What is not guarded: between Fleet's last look (the status and the files git is told not to check, and on Windows
  the links, all read again once Fleet has deleted the six folders) and git's own remove, a process
  Fleet does not track (one the session left running, say) can still write in the worktree. Git refuses a changed or new
  file itself, but deletes an ignored one written then, and on Windows follows a junction put there then (one in place
  of a tracked folder, to a copy just like it, shows nothing in `git status` there). Fleet's own cannot write there
  then: the session's claude has ended, another session in it keeps it, and nothing starts in a worktree being removed.
  So decision 1's «nothing is deleted through a link» holds against what Fleet runs, not against such a process.
- Not guarded either: a setting changed between Fleet's look and git's own reading of it (decision 10), and a flaw in git
  itself. Git has no way to be held to the settings Fleet read, so the look comes last before each git that could run a
  command, moments before it. A process on this computer that can write there runs commands already; one that
  synchronises the folder from elsewhere is what remains. Nor does Fleet know what a filter of the user's own runs on a
  repository's word (Git LFS reads `.lfsconfig` from its files).
- **Ordinary repositories that are refused** (no worktree for a session, and one made before stays when its session is
  removed; a session without a worktree starts as before): with `git lfs install --local` or any `lfs.*` setting (Git LFS
  writes `lfs.<url>.access` itself after a login); with initialised submodules (`submodule.*`), and a submodule's own
  checkout (`core.worktree`); a partial clone; a remote that is a folder, `file://` or `git://`; with a `core.sshCommand`, a
  credential helper, an `include` or an `includeIf` of its own; and with any other setting somebody added there
  (`commit.gpgSign`, `pull.rebase`, `core.longPaths`, `gc.auto`, what `git maintenance start` writes). The refusal names
  the setting and the repository to the owner, and the two ways on: start with the separate copy off, or look at the setting first
  if they did not set it. It never gives a command that takes one out. Two lists were tried, of the settings a repository needs
  and of plain preferences, and both were wrong: without git-crypt's filter secrets are committed in plain text, and without its
  `fetch.prune` or `push.default` the user's own opposite value deletes or pushes work. Too strict is the side to err on: a
  setting joins the list once somebody needs it and it is shown to run nothing.
- A worktree with a submodule is kept by git's own refusal, no longer by the changes in the submodule, so after Fleet
  deleted the six folders (above).
- Not guarded either: a hub restarted or replaced by a release while a worktree is being removed forgets that it is (it
  keeps this in memory), so a task can be filed in that repository until git is done, seconds as a rule.
- Fleet does not look at commits a session made on a detached HEAD in its worktree and then left by checking its branch
  out again: only that worktree's HEAD reflog reaches them, and `git worktree remove` deletes it. They are then found
  only with `git fsck --lost-found`, until git's gc prunes them (two weeks by default). Keeping every worktree whose
  reflog holds a commit no branch has would keep any where a session rebased or amended, so «nothing would be lost»
  holds for files and branches, not for such commits.
- Two computers that see one repository through a shared folder do not see each other's sessions: a clean worktree can go
  from under a session of the other computer that runs in it. Each computer makes its own worktrees, so this needs a
  session started by hand in another computer's worktree.
- The node's queue of events holds 1,000 at most, oldest dropped first: a node away from its hub long enough can lose a
  `session.worktree`.
- Lysica's states-only answers (A-3, ADR-024) give a worker's `branch` only in the form its node makes it, `fleet/` and a
  slug of the session's name and id, through the guard her names pass (`asIdentifier`), and null in any other form. Its
  words are the name's, slugged, a name the guard withholds included: no markup, line break or lookalike gets through,
  and what is left is the gap ADR-007 names for names that pass the guard. Narrower than N-7 showed it (raw, whatever
  the session's record says); wider than leaving it out, since the slugged words of a name the guard withholds still show.
  (Added by an agent where N-7 met A-3, after the owner's yes: not read by the owner yet; decision card A-3-OD, item 6,
  not undone by a line of its own: ADR-024, «Added after the owner's yes».)

**Wrong if:** after a `session.worktree` event that says `removed`, `git branch --contains <its tip>` in that repository
lists no branch, or a file Fleet deleted with a worktree was in no commit and in none of the six folders of decision 1,
or any file outside the worktree changed, unless a process Fleet does not track wrote in the worktree after Fleet's
last look (Consequences, «What is not guarded»).
