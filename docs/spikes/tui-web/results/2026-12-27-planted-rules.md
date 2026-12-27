# Whether a file a page planted beside the pages a session reads becomes the project's instructions (2026-12-27)

Real Claude Code 2.1.358 on Windows and 2.1.341 on Linux (Fleet's node image, no network), driven by `../scripts/planted-rules.mjs` against a
stand-in for the model: no login, no tokens, a config folder of its own that was empty. It answers one question of
[ADR-040](../../../decisions/ADR-040-every-session-has-a-browser-the-owner-can-watch-hold-and-share.md): Playwright MCP saves a download under
the name the page gives it, into `.playwright-mcp` in the session's working folder, where it also writes each page as text. A page can name
its download `CLAUDE.md`.

**Yes: without a setting, one read of a page file there sent the planted file's words to the model, which had not been sent them before the
read. They came in a system reminder, «Contents of <the planted file's path>:» (`plantedCameAs` in the kept lines), the shape a folder's
`CLAUDE.md` is handed over in; in the one request looked at by hand it stood behind the read's result, which no line records. With `claudeMdExcludes: ["**/.playwright-mcp/**"]` in the session's own settings file (`--settings`)
they were never sent, as long as the read spelled the folder that way.** Claude Code holds the pattern against the path as the read spelled
it: on Windows a read through another letter case of the folder, through its short name or through its name with a stream's after it got
past a pattern that did not name that spelling («Another spelling»). Fleet's sessions get three patterns: every letter case with anything
after the name, and the two shapes of short name (`packages/claude/src/launch.ts`, `BROWSER_FILES`). **A list of spellings cannot be shown
complete:** a link or junction to the folder under another name is not covered, and was not run.

Each run: a folder as Playwright MCP leaves it (`.gitignore` of `*`, `page-<time>.yml`), the planted file with a word made up for that run, the
model's stand-in asks for one Read of the page file, then one more prompt. «Sent»: that word is in a request to the model by the end of the
run, so a file taken up only with the next prompt would show too. The probe as it is now has a turn before the read as well, and says in
what shape the word came: the twelve runs of 2026-12-27 with it (Windows, `CLAUDE.md`) are [`2026-12-27-planted-rules.jsonl`](2026-12-27-planted-rules.jsonl),
one line each, with the patterns it ran with; in none had the word been sent before the read. The table below was run before that turn was added, and its lines were not kept.

| Planted file | Setting | Windows 2.1.358 | Linux 2.1.341 |
|---|---|---|---|
| `CLAUDE.md` | none | sent after the read | the same |
| `CLAUDE.md` | `**/.playwright-mcp/**` | never sent | never sent |
| `CLAUDE.md` | that folder's own path, `<working folder>/.playwright-mcp/**` | never sent | never sent |
| `CLAUDE.md`, working folder below `.claude/worktrees/<name>` | none | sent | sent |
| `CLAUDE.md`, working folder below `.claude/worktrees/<name>` | `**/.playwright-mcp/**` | never sent | never sent |
| `CLAUDE.local.md` | none | sent | not run |
| `CLAUDE.local.md` | `**/.playwright-mcp/**` | never sent | not run |
| `AGENTS.md` | none, and both settings | never sent | not run |

- Every run once, but `CLAUDE.md` without a setting and with the pattern on Windows, twice. The page's own word reached the model in every run:
  the read worked.
- **No run asked before the read** (no `PermissionRequest` hook came, in the default permission mode): a page file in the working folder is read
  without a question.
- **A working folder under the system's temp folder shows nothing.** There, on Windows, no instructions file reached the model at all: not
  the planted one, not a `CLAUDE.md` at the project's root, not the user's own in the config folder, with a git repository there or without. The
  runs above had their folder in a repository's ignored `tmp/` (Windows) and in the home folder (Linux). Why was not looked for.
- `AGENTS.md` was planted in a project that has a `CLAUDE.md` of its own at its root (the repository's). A project without one was not run.

## Another spelling of the folder
Windows, 2.1.358, `CLAUDE.md`, each run once with the turn before the read: the kept lines. NTFS finds the folder under any letter case, under
its 8.3 name (of two shapes) and under its name with a stream's after it.

| The read names the folder | `**/.playwright-mcp/**` | every letter case | that, and `PLAYWR~*` | Fleet's three patterns |
|---|---|---|---|---|
| `.playwright-mcp` | never sent (the table above) | not run | not run | never sent |
| `.Playwright-MCP` | **sent** | never sent | not run | never sent |
| `PLAYWR~1`, its short name | sent (a run before the lines were kept) | **sent** | never sent | never sent |
| `PLE94B~1`, its short name where four folders beside it begin alike | not run | not run | **sent** | never sent |
| `.playwright-mcp::$INDEX_ALLOCATION`, the folder by its stream's name | not run | not run | **sent** | never sent |

- Claude Code **asked before the read through a short name and through the stream's name** (one `PermissionRequest` each, default permission
  mode; the probe said yes); the other two spellings were read without a question. With every folder of the path under its short name it
  asked as for a file outside the working folder: seen once while the probe was built, by a version of it that is not kept, so no line
  records it.
- That the words count as instructions to the model was not measured; that they come in the shape of a folder's `CLAUDE.md`, and that the
  setting for those files keeps them out, was.
- Not covered by Fleet's patterns, and not run: a link or junction to the folder under another name. Not run: macOS, where the letter case
  matters too; a short name of a third shape, if Windows has one.

**Not checked:** whether a project's own `claudeMdExcludes` and the session's add up (Claude Code's documentation says such lists are merged);
a download of a real page through Playwright MCP landing under that name (the server's code was read, not run); macOS; any other version of
Claude Code; a session started by hand in that folder, which gets no settings of Fleet's.
