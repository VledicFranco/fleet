# ADR-005 · Lysica, the commander: a supervisor with a persona, a voice and Gemini's studio, on the owner's own accounts

- **Status:** Accepted (2026-12-12, by the owner: «create Lysica, the commander agent that will speak with me through
  the web interface to coordinate other agents, she should universally have tools to control the sessions, create,
  delete, and do everything in my computer through other claude agents. If possible it should re-use my claude code
  accounts. Bring the text to speech and speech to text. Also bring the gemini capabilities of ../mallow's Mili […]
  Take the key from there, that one is mine too […] Use FCA»).
- **Date:** 2026-12-12
- **Amended by:** [ADR-008](ADR-008-lysica-is-the-supervisor-and-always-awake.md): she is the only supervisor and the
  hub keeps her awake; the owner no longer wakes her, and `POST /api/supervisor` is gone.
- **Decided by:** the owner (the request); the shape below by the agent that built it. Decision 3 widens what the owner
  can grant (D-3 is otherwise unchanged); the owner confirms it, by name, when granting the merge to `main`.

## Context
- Fleet already has a supervisor: an ordinary Claude Code session with the `fleet` MCP tools and a charter
  (`packages/hub/src/api/supervisor.ts` at the time, RFC §4.5). It runs on the owner's accounts and follows them through rotation,
  so it already satisfies P-2 to P-5. It had no persona, no voice, no chat page and no picture tools, and its prompts to
  workers become suggestions unless the owner grants drive per session (D-3).
- Credi (the owner's `creditcomex` repository) is built from ordered persona layers, with her mood and stickers picked
  by code, never by the model, and a living face animated in CSS. Mili (the owner's `mallow` repository) calls Gemini
  over plain REST: images with `gemini-3-pro-image`, review and transcription with a flash model, and an edit recipe
  ("one change, change nothing else"). Their sticker kits make 512 × 512 WebP under 100 KB with a 16 px margin and an
  8 px white die-cut stroke.
- `GET /v1beta/models` with the owner's key (2026-12-12) lists `gemini-3-pro-image`, `gemini-3.8-flash` and
  `gemini-3.8-flash-tts`; the TTS model answers `audio/wav` and reads any style direction aloud (probed).

## Decision
1. **Lysica is the supervisor, not a new runtime.** `POST /api/lysica` starts a `supervisor` session named `Lysica`
   with her charter (Credi-style layers in `hub/src/lysica/persona.ts`), on the account with the most headroom and with
   `autoRotate` on: she runs on the owner's own Claude Code accounts and moves with them (P-2, P-4). She is found by
   role and name; nothing about her is stored.
2. **Her conversation is her session's hook events.** The page sends prompts through the existing prompt route and
   reads `UserPromptSubmit`, `PreToolUse` and `Stop` events; Fleet still never parses transcripts.
3. **"Universal control" is an owner switch, not a new default.** `POST /api/lysica/drive` (owner only, audited) lets
   every supervisor act on every `worker` as if granted drive: prompt, answer, keys, interrupt, kill, forget, handoff.
   The hub cannot tell supervisors apart (they share the API token), so the switch says so, and while it is on every
   other page shows a warning with one-click off. It never reaches `supervisor`, `login` or `probe` sessions, and the
   owner typing still wins. Off by default, so D-3 stands until the owner flips it; it stays on until they flip it back.
4. **Gemini lives on the hub, behind `@fleet/gemini`** (a level-1 adapter with an injected fetch). The key is
   `GEMINI_API_KEY` for the hub only (a gitignored `.env.local` for `npm run hub`), never in a session's environment,
   an MCP config, a URL, an error or the repository (the node strips it from every session it starts). Every studio
   call is audited (`audit.lysica.*`); voice is owner-only and not audited, since its words are already in her
   session's events.
5. **Her studio tools are MCP tools on the `fleet` server** (`gemini_design_image`, `gemini_edit_image`, `gemini_look`,
   `gemini_search`, `gemini_gallery`). Because the node allows `mcp__fleet` without prompts, what they touch on disk is
   kept to pictures inside the session's working directory: a reference must resolve inside it, must not be a link and
   must have real image bytes (the hub checks the bytes again); `saveTo` creates a new image file inside it and never
   overwrites.
6. **Voice goes through the hub too:** her replies are spoken with Gemini TTS sentence by sentence, the owner's
   recordings are transcribed by Gemini; both routes are owner-only.
7. **Her art is generated offline and committed** (`scripts/looks/`, Python like the two kits it copies): Gemini
   paints her from committed canon references, code keys, die-cuts and encodes. Her live face swaps those frames by
   mood, blinks and moves its mouth with her voice level.

## Alternatives rejected
- **Call the Anthropic API directly, as Credi does:** it needs an API key or the subscription's credentials outside
  Claude Code, which P-3 and P-4 forbid, and it would not reuse the owner's accounts.
- **A new session role `commander`:** a protocol change every node must learn, for nothing the supervisor role does
  not already carry.
- **Give her drive on every session by default:** it would silently reverse D-3; the owner can turn it on in one click.
- **Gemini calls from the MCP process:** the key would sit in every supervisor's MCP config and environment.
- **Browser speech (`speechSynthesis`, Web Speech recognition):** voices vary by browser and recognition sends audio
  to a third party the owner did not choose; Gemini is the owner's own key, already granted.

## Consequences
- New: `packages/gemini`, `hub/src/lysica/`, `hub/src/api/lysica.ts`, `mcp/src/studio.ts`, `web/src/lysica/`, the
  hub's `settings` and `media` tables, and about 8 MB of committed art.
- Gemini usage spends the owner's credit; the audit log shows each studio call. Since V-4 the owner may cap the supervisor's
  studio calls a day (`FLEET_SUPERVISOR_STUDIO_PER_DAY`, docs/spec.md «Arbitration»); a picture is at most 16 MiB and stored pictures are kept until the owner deletes
  them from `<hub data>/lysica/media/`. Without a key, Lysica still works, without her studio and voice.
- A supervisor (any supervisor, not only Lysica) now has the studio tools and, with the switch on, drive on every
  worker; a prompt-injected supervisor could do more. The owner typing, the login and probe refusals and the audit log
  stay as before; RFC O-1 ([threat model](../standards/threat-model.md)) should cover it.

**Wrong if:** `GEMINI_API_KEY` or any Claude credential appears in a session's environment, an MCP config, a log or the
repository; or a supervisor acts on a worker it was not granted while the switch is off; or Lysica's session is not an
ordinary `claude` process on one of the owner's accounts.
