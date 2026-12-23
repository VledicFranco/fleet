# ADR-031 · The owner's accounts are one list over whoever keeps each, and one used in a browser is reached by that browser's own switch

- **Status:** Accepted 2026-12-23 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. What it changes in two accepted
  records is accepted with it: ADR-024, decision 4, and ADR-010 §7 (both under «Decided by»). The owner did not choose any point of it; one word of theirs reopens it.
- **Date:** 2026-12-22
- **Decided by:** an agent, for task E-5 (issue #281). Amends ADR-024, decision 4: two more texts pass the guard on names (point 3); and ADR-010 §7:
  a browser's switch is on the Plugins page too, and asks first where accounts are in that browser (point 4).

## Context
- E-5 wants every account of the owner's outside Fleet in one list, with its domain, its kind, how it is reached, its grant and
  what it is for, so that Lysica finds the one that answers. Six tasks build on that list.
- The plugin host already keeps an account's record, its secrets in the vault and its grant (ADR-017 §5). A bank, a shop or
  a utility has no plugin: it is used in a browser whose profile keeps the login on one of the owner's computers (ADR-010 §5-7), and
  nothing said which account is in which profile.

## Decision
1. **A list over keepers, not a store.** `packages/hub/src/connections/` asks each keeper (`AccountKeeper`: `accounts`, `remove`) for
   what it has and keeps nothing itself. The plugin host is one, and a connection's row gains a domain and a purpose. `browser.ts` is
   the other, with one row an account. The folder never imports `plugins/`; the host is handed to it.
2. **A browser account's login is in neither the record nor the vault.** It lies in the profile's folder on that computer, made by the
   owner's own hand, and Fleet never reads it (ADR-010 §6). The record names the computer and the profile. AC-1's «secret in the vault» is
   so of every secret Fleet is given: a plugin's.
3. **She finds an account by reading the whole list.** `fleet_connections` gives each account's name and purpose as the owner
   wrote them, or a plugin's own summary. The tool answers states only, so these two pass `asIdentifier` (160 characters for a purpose);
   a purpose it would withhold, or the name of an account in a browser, is refused when the owner writes it. A plugin's account may have
   such a name, as before: she then gets it as null, with what it is for. A purpose is a sentence, not an identifier: it joins the gap ADR-007
   names for names and folders. Only the owner's routes write one, and the free cookie opens those (ADR-013).
   A name or a purpose shaped like a secret (as the memory redacts) is refused too; a password written as a plain word is not recognised.
4. **The grant of a browser account is its profile's switch,** which exists already and is shown, never copied. It opens the
   whole browser, so every account in one profile is in one domain (or all in none): adding another domain's is refused, and moving one moves
   all. The pages open it, or add an account to one that is open, only after a question that names the accounts in it. Removing the last
   account in a profile closes the switch. That stops no session: Lysica can start, restart or move none there, and one that has the
   browser then keeps it until it is stopped. The page names it, before the yes and after. A start of hers that is on its way at that moment gets the browser
   too, and the page cannot name it yet. Stopping it with the account was not chosen: it may be
   the owner's own, or in the middle of a payment.
5. **An account in no domain is shown to the owner and to Lysica,** counted in every list she asks of one domain, and is no domain's worker's
   to use. That, and that an account's login goes only to workers of its own domain, is Lysica's instruction: the hub refuses her no
   other start until A-15 and W-7. No worker is given a credential that reads the list, but one that takes the free cookie can, like the rest
   of the owner's page, and can write what an account is for and which domain it is in, which she reads as the owner's words (ADR-013, T-3). O-2's AC-5 as it is
   written closes neither; TM-2 of the threat model asks for both, so O-2 has to take them in.
6. **One act removes one** (AC-3): Settings, Remove, a yes. For a plugin's it ends the access, the secrets, what was read and the row,
   as before; for a browser's, the record and, as in 4, the switch. The confirmation says that the login itself stays there, and which session has it.
7. **The seam for W-3:** a saved workflow is a third keeper and a third value of `reach.by`. A reader that does not know a value says
   «another way» and still lists the account.

## Alternatives rejected
- **Everything inside `hub/plugins`:** a browser account would be a plugin that reads nothing, with a health, cards and a form it has no use for.
- **One new store that owns every account:** the plugins' rows would move, an older hub would not find them, and an account would have
  two records that can disagree.
- **A search in the tool:** a miss would read as «there is none», and she knows the owner's words in any language. Forty and forty
  accounts fit in one answer.
- **The domain in the owner's domains file:** nothing in Fleet writes that file (ADR-021), so an account could not be added on the page.
- **A switch of its own for each account:** it would promise what a shared browser cannot keep.

## Consequences
- **Rolling back is safe:** an older hub reads the rows and leaves out what it does not know. If the owner changes anything of a plugin's account
  there, also who may read its words, its domain and purpose are lost and have to be written again. A browser first used there counts as
  «no session yet» until a session uses it once more.
- While her MCP server is newer than the hub, the tool says that hub has no such list. An older hub counts her past calls of it as
  outside text, so that conversation counts as untrusted there.
- The free cookie can read where the owner's bank is and in which browser. The threat model's A7 has it.

**Wrong if:** the page says that Lysica can no longer use a browser while a session has it, and does not name that session; a secret is in what `GET /api/connections`, `fleet_connections` or the audit log answers; Lysica starts a session in the browser of
an account after its removal, with no other account in it; two accounts in one browser are in two domains; or the owner asks for something an
account's purpose names and she asks where it is.
