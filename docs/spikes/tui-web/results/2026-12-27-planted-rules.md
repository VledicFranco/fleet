# Whether a file a page planted beside the pages a session reads becomes the project's instructions (2026-12-27)

Real Claude Code 2.1.358 on Windows and 2.1.341 on Linux (Fleet's node image, no network), driven by `../scripts/planted-rules.mjs` against a
stand-in for the model: no login, no tokens, a config folder of its own that was empty. It answers one question of
[ADR-040](../../../decisions/ADR-040-every-session-has-a-browser-the-owner-can-watch-hold-and-share.md): Playwright MCP saves a download under
the name the page gives it, into `.playwright-mcp` in the session's working folder, where it also writes each page as text. A page can name
its download `CLAUDE.md`.

**Yes: without a setting, one read of a page file there sent the planted file's words to the model as the project's instructions, and they
were sent again with the next prompt. With `claudeMdExcludes: ["**/.playwright-mcp/**"]` in the session's own settings file (`--settings`)
they were never sent.** Fleet's sessions get that setting (`packages/claude/src/launch.ts`, `BROWSER_FILES`).

Each run: a folder as Playwright MCP leaves it (`.gitignore` of `*`, `page-<time>.yml`), the planted file with a word made up for that run, the
model's stand-in asks for one Read of the page file, then a second prompt. «Sent»: that word is in a request to the model.

| Planted file | Setting | Windows 2.1.358 | Linux 2.1.341 |
|---|---|---|---|
| `CLAUDE.md` | none | sent after the read, and with the next prompt | the same |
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

**Not checked:** whether a project's own `claudeMdExcludes` and the session's add up (Claude Code's documentation says such lists are merged);
a download of a real page through Playwright MCP landing under that name (the server's code was read, not run); macOS; any other version of
Claude Code; a session started by hand in that folder, which gets no settings of Fleet's.
