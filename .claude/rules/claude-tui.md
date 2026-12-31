---
paths:
  - "packages/claude/**"
  - "packages/fake-claude/**"
  - "packages/terminal/**"
  - "docs/spikes/**"
---
# Claude Code's screens, fake-claude and the terminal
- `packages/claude/src/classify.ts` is the only screen-text logic in Fleet, with `box.ts` beside it, which reads what stands in the prompt box
  that classify finds, by classify's own rules (imported, never copied), `asks-for.ts`, which tells which call the dialog that classify read asks for, `website.ts`, which judges what
  classify read of the sandbox's question, `limit.ts`, which reads the limit notice, on a screen and in the `StopFailure` hook, and `usage-panel.ts`, which reads the `/usage` page. No regex over output elsewhere.
- A new screen from real Claude Code: copy it **verbatim** into a fixture in `classify.test.ts` (from a real run, with
  personal details replaced by placeholders: `/home/me`, `someone@example.com`, `Etc/UTC`), teach `classifyScreen`,
  then draw it in fake-claude (`src/tui/render.mjs`, reached from `flows.mjs` or `input.mjs`) with a test in
  `fake-claude.test.ts`. The strings in `docs/spec.md` «Screens fake-claude must reproduce» stay in step.
- P-3 and P-4: `launch.ts` strips `STRIPPED_ENV`; `cli.ts` reads login state only from `claude auth status`; nothing
  reads a credential file or the keychain. A change to either is a security review (Law 2).
- Process cleanup (`terminal/src/proctree.ts`) trusts a pid only with its command line, never signals Fleet itself, its
  ancestors or its group; test processes are ended only as CLAUDE.md ⛔ says.
- `docs/spikes/` is evidence: never edited to match the code.
