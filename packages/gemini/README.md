# @fleet/gemini

Gemini behind a port: the client the hub uses when Lysica (the commander, [ADR-005](../../docs/decisions/ADR-005-lysica-the-commander.md))
paints or edits an image, looks at one, answers a question grounded in Google Search, speaks a reply aloud or turns
the owner's voice into text. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)), kind adapter: it
wraps one outside thing, Gemini's REST API, and imports no other package. Ported from Mili's adapters in the owner's
`mallow` repository (`mili-turn/adapters/gemini.ts`, `speech.ts`) and its prompting guide.

## Interface
- `@fleet/gemini` (`src/index.ts`): `createGemini({ apiKey, fetch?, models?, baseUrl?, timeoutMs? })` returns a
  `Gemini` with `image`, `edit`, `look`, `ask`, `speak` and `transcribe`; `GeminiError` (with the HTTP status the hub
  answers with). The models, unless told otherwise: `gemini-3-pro-image`, `gemini-3.8-flash`, `gemini-3.8-flash-tts`. Also
  `DEFAULT_VOICE` (`Leda`), `VOICES` (the prebuilt voices), `ASPECT_RATIOS`; the prompt recipes `editPrompt` and `transcribePrompt`; `pcmToWav`.

## Boundary
Talks only to `generativelanguage.googleapis.com` (`POST /v1beta/models/<model>:generateContent`) with the key in
the `x-goog-api-key` header, never in a URL. The key is a Gemini key the owner gives the hub (`GEMINI_API_KEY`); it
is not a Claude credential (P-3 is untouched) and it never appears in an error or a log: Gemini's own error text is
scrubbed of it.

## Ports
`fetch` comes in through the config (the global one in production, a stub in tests); the models and the base URL
too, so a test or a fake server can stand in for Gemini. Every call has a deadline (`timeoutMs`, images three times
as long), so a hung Gemini becomes a `GeminiError` 504, not a stuck request.

## Domain
How Fleet words its asks (`prompts.ts`): an edit locks Image 1 and makes exactly one change ("Change nothing else",
Mili's guide §4); a transcription is exact, in the spoken language, with names as spelling hints. What an answer
means (`client.ts`): the last non-draft picture, the grounded sources, audio as a WAV a browser plays (`wav.ts`), and a
refusal as a status: 400 bad ask, 402 out of credit, 422 nothing came back, or a transcription broken off (with Gemini's reason), 429 slow down, 502
unreachable or failing, 504 too slow.

## Inside
`prompts.ts` and `wav.ts` (pure) ← `client.ts` (the one call shape and the six methods) ← `index.ts`.

## Verification
`npm --workspace @fleet/gemini test` (`src/gemini.test.ts`): request shapes against a stub fetch (model, header,
reference order, modalities, voice, grounding tool), answers (draft pictures skipped, sources, PCM wrapped as WAV),
every failure as a status, and the key absent from URLs and errors. The hub's routes that use it are covered by
`packages/e2e/tests/lysica.spec.ts` against a fake Gemini.

## Observability
None of its own: it returns values or throws `GeminiError`. The hub audits each studio use (`audit.lysica.*`; voice
is owner-only and not audited) and logs failures with the `[fleet-hub]` prefix.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Lysica» (routes and `GEMINI_API_KEY`), ADR-005, and the art pipeline that also
uses Gemini, [`docs/lysica/LOOK.md`](../../docs/lysica/LOOK.md). A new Gemini ability: a method here with its stub
test, then a hub route and an MCP tool that call it.
