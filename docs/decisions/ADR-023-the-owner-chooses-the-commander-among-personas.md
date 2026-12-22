# ADR-023 · Fleet ships two built-in personas with their own looks; the owner chooses one first, and saves their own over them

- **Status:** Accepted (2026-12-22, by the owner, «yes to all», to a list that asked «Accept design decisions ADR-020 to 023 and 025, but connect no outside webhook until A-2 is enforced»)
- **Before that:** accepted on 2026-12-20 by the agent the owner gave this goal, in their words «create Aurora, the second default agent persona available in Fleet, make a feature where if the local cluster hasnt chosen a default agent, the first step is always to pick one, you can always change it later, or create a new one and switch to those ones saved in the persistence of the cluster (so the open features have to be refined to accept this new idea)». The yes does not say that the owner read this text.
- **Date:** 2026-12-20
- **Decided by:** an agent, for V-10 (#272)

## Context
- Since d622ceee (#338) one file (`FLEET_LYSICA_PERSONA`) set one persona's name, identity, style and voice; without the file
  she was this repository's Lysica. V-10's AC-2 asked for "a neutral default that works", and AC-3 for no persona text or
  picture outside that default and the owner's configuration (`gh issue view 272`).
- The owner asked instead for a second built-in persona, Aurora, painted from a reference picture they gave; for the choice
  of commander to be the first step while nobody made it; and for personas of their own, saved on the hub, to switch among
  (their words above).
- Pictures are not configuration a page can make: each look is 100 to 120 files built offline by Gemini and code
  (`scripts/looks/`, 81 Gemini calls for Aurora's, `docs/aurora/LOOK.md`). V-11 (#273) is the task that would paint a new
  look from the owner's pictures.
- The hub keeps every feature's state behind one door (ADR-016); her persona file is already that file's only home, read at
  every step, and a hub on standby writes nothing (`packages/hub/src/lysica/persona-file.ts`).

## Decision
1. **Built-in personas, each a look.** Fleet ships `lysica` and `aurora`: a name, an identity, a style, a voice and a folder
   of pictures (`packages/web/assets/<look>/`, served at `/<look>/`). Every layer that keeps her safe is the same for both.
2. **The owner chooses; nobody chose is a state.** The persona file holds `chosen`, a built-in or saved persona's id. With no
   `chosen` the built-in Lysica commands, her charter byte for byte as before, so a release changes nobody's commander, and
   the page asks who commands before anything else (UX.md rule 3). Choosing changes her between turns, as the same session.
3. **The owner's own personas are saved over a built-in one.** Each saved persona names its `base` built-in persona, whose
   pictures it wears and whose fields fill what it leaves out. At most 20, in the same file; the first V-10 file reads as
   the saved persona `custom`.
4. **Only the owner changes them.** The routes that choose, save and remove are owner-only; the supervisor reads. A persona
   in force cannot be removed (409).
5. **AC-2 and AC-3 change meaning:** the default is "nobody chose: the page asks", not a neutral persona; the repository
   holds the built-in personas' texts and pictures, and nothing else of any persona.

## Alternatives rejected
- **A neutral built-in persona (V-10 AC-2 as written):** the owner asked for two characters and a choice; a third, blank one
  would be a persona nobody picks.
- **Choosing in the page only (browser storage):** the hub speaks in her voice and writes her charter; a choice only one
  browser knew would leave the phone and the hub disagreeing.
- **Each persona its own file:** one file keeps the choice and the personas consistent in one atomic write, and the mending
  of a broken file (copied aside, audited) stays one path.
- **Pictures per saved persona:** no way to make them without V-11; a saved persona wears its base's look until then.

## Consequences
- The page loads the look of the persona in force; nothing of a look is fetched before the page knows which one it is.
- `PUT /api/lysica/persona` is gone; the routes are `GET /api/lysica/personas`, `POST …/personas/choose`, `POST …/personas`,
  `PUT` and `DELETE …/personas/:id` (`docs/spec.md`). A script that used the old route gets 404.
- Aurora's canon was painted from a reference picture that is not in the repository: repainting her canon needs it again.
- Her session is still named `Lysica`, whatever persona commands, so the keeper finds it.
- Gone back to a release before this one, the hub does not know `chosen` or `personas`: Lysica commands there, the file keeps
  both, and the choice is in force again when this release returns.
- What a release cannot read in the file it sets aside and leaves in it, rather than refuse the file: a third built-in
  persona, or a longer text, survives a release that is taken back.

**Wrong if:** a hub with no persona file shows the page anything but the choice of commander first, or a choice made on one
device is not the one the hub's next spoken reply uses.
