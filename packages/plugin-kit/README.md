# @fleet/plugin-kit

What a Fleet plugin is written against: what it declares, what the hub hands it, the checks on what it gives back, and the
suite every plugin passes. A new ability is one package on this one, and one line in the hub's registry.

## Interface
- `@fleet/plugin-kit`: `definePlugin` and its types (`Manifest`, `HubPlugin`, `ToolDef`, `ActionDef`, `OAuthDef`), the
  context (`PluginContext`, `AskedContext`, `Live`, `Child`), the four errors with a meaning (`AuthNeeded`, `NeedsSetup`,
  `RetryAfter`, `TooLarge`), `NotAllowed` with the rules behind it (`addressOf`, `savedOf`, `collectionOf`), `plain`, `ref`,
  `notFacts`, `wholeOf` and `WHOLE` (whether a tool's facts are all there is, and what that means to Lysica), `checkCards`,
  `waiting`, `hostAllowed`, `linkAllowed`, and `z` (zod 4).
- `@fleet/plugin-kit/chat`: what chat plugins share: the model of conversations and messages, the rule of who waits, the
  card, «Seen», the summary and Lysica's digest. A chat plugin only reads its provider.
- `@fleet/plugin-kit/web`: the types of a plugin's own card (`FaceProps`, `Faces`).
- `@fleet/plugin-kit/testing`: `fakeHost`, `pluginSuite`, `assertCards`, `json`: for tests only (G-PLUGIN).

## Boundary
- It holds no state and starts nothing: the hub's plugin host (`packages/hub/src/plugins/`) owns timers, back-off, secrets,
  health, routes and the audit.
- The contract has no way to send a message to a person. `ctx.fetch` can do what the credential allows, so a plugin asks its
  provider for read access only.
- It grows by optional fields. A breaking change is a new `api` number beside this one.

## Ports
`@fleet/protocol` for the shapes of cards, zod, and React's types for a face.

## Domain
A **plugin** has **connections** (accounts). Each reads on a timer (`refresh`) or holds something open (`listen`), and saves
**data**: a cache. What the provider cannot give again is the connection's **state**. From all connections the plugin draws
**cards**; what waits for the owner is an item with the tone `needs-you`, and an item's id is its own among all of its card's.
Somebody who wrote in a chat is no such item (H-22): `chat/card.ts` sends it quiet with `message: true`, on a quiet card, and the
page says who wrote on one line of its own, counting them by name; where no name is known (a direct chat without one, a group whose
last writer has none) the item says `unnamed: true`, and never an empty `who`.
A connection that is not set up is in no list: `cards` and a tool's `run` are given its title as `missing`, so that nothing
over several accounts calls itself whole without it. A **tool** answers Lysica with `facts` (tokens the
code computed) apart from `words` (what other people wrote); of a connection that cannot be read now they say `whole: false` and
why (`wholeOf`), since nobody knows what came after its last read. An **action** is a button of the owner's: it may say what it
did (`message`) and how to take it back (`undo`, offered for a minute; what it needs it keeps in its closure). `config` is
parsed as the owner saves the form, so settings that do not fit together are refused there. What `listen` returns is
awaited as the connection closes, for at most 0.8 s, and may still save.

What the context refuses it refuses in Fleet's own words (`NotAllowed`): an address the manifest does not name, more than
4 MiB saved, a bad collection name, work that goes on after its call was over. An error a plugin leaves behind (a timer, a
promise nobody awaits) ends the call it came from and nothing else.

### Writing one
1. Copy `packages/plugin-github` (an account, a token, a list, a tool); `plugin-board` is the one without an account. Rename
   it in its `package.json`, name it in the `dependencies` of `packages/hub` (and of `packages/web` when it has a `./web`),
   and run `npm install`. In its manifest set `kind` to what its account is (`CONNECTION_KINDS` in `packages/protocol/src/connections.ts`), or leave it out for
   `other`: Lysica reads it in the list of the owner's accounts, and the copy says `code`.
2. Its line in `packages/hub/src/plugins/registry.ts`, and in `packages/web/src/plugins/registry.ts` for a `./web`.
3. `pluginSuite` with an upstream that answers, and a stand-in with its `seeds` in `packages/fake-providers`: then
   `npm run k8s -- env up --seed` shows it on a canvas.

A card's `size` is its height on the canvas: `s` one row, the headline and one item; `m` two rows, the first
block that is not figures and up to three of its items; `l` three rows, every block that fits, or a face. On a phone each is
one row. The opened card has all of it. A face is not asked to draw an `s`. An `icon` is one of the names in
`packages/web/src/kit/icons.tsx`; another is drawn as a plug. A button whose `id` is in no `actions` is a bug: the suite
fails on it, and the owner who presses it is told that the plugin cannot do it.

## Inside
`src/define.ts` (the shape), `src/context.ts` (what it is handed), `src/plain.ts` (safe text), `src/check.ts` (cards checked
part by part), `src/limits.ts` (what the context refuses), `src/chat/` (a component with its own door), `src/web.ts`, `src/testing.ts`.

## Verification
`src/kit.test.ts` and `src/chat/chat.test.ts`; and every plugin's own run of `pluginSuite`, which breaks its provider in each
way a real one can.

## Observability
`ctx.log(event, counts)` goes to the hub's log under the plugin's and the connection's name; it takes no free text.

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md), [`architecture.md`](../../docs/standards/architecture.md).
