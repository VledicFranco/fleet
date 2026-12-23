# ADR-010 · The hub keeps an encrypted vault of the owner's non-Claude secrets, and a session can have a browser with a persistent login

- **Status:** Accepted (2026-12-17, by the owner, «do a SOTA to make a local secrets vault, so that any agent can have access to secrets. Also add the ability of any session to have a playwright browser where it can access with secrets injected to them (e.g. my whatsapp web already open, my different gmail accounts, etc) or access them arbitrarily. All encrypted locally and with access through web so that I can add them too or see what secrets are saved»)
- **Date:** 2026-12-17
- **Decided by:** the owner (the goal); the design by Lysica after research (sources below)
- **Amended by:** [ADR-031](ADR-031-the-owners-accounts-are-one-list-over-whoever-keeps-each.md), point 4 (accepted 2026-12-23 by Lysica): the switch of §7 is on the
  Plugins page too, and where accounts of the owner's list are in that browser a question names them before it opens.

## Context
- Sessions had no way to use the owner's other credentials (an API key for a script, a site login): the owner pasted them
  into prompts, which puts them in transcripts.
- Scope rule P-3 (RFC 001 §6.1) forbids Fleet to read, store or forward **Claude** credentials. Other credentials are
  not Claude's: this ADR scopes them in, and keeps Claude's out by refusing them.
- Only Lysica gets MCP servers today (`hub/src/fleet/keeper.ts`, `node/src/daemon/launch.ts`); a worker has no
  credential of its own toward the hub.
- `hub.audit` events are pushed live to every open browser (`hub/src/fleet/hub.ts`): a value in audit data would leak.
- Research (Dec 2026): Node's AES-256-GCM is what Infisical and sops use for values
  ([Infisical](https://infisical.com/docs/internals/security), [sops](https://pkg.go.dev/github.com/getsops/sops/v3));
  keytar is archived and `@napi-rs/keyring` is the maintained OS-keychain binding
  ([npm](https://npmjs.com/package/keytar)); WhatsApp Web keeps its pairing in the whole browser profile, not cookies
  ([whatsapp-web.js LocalAuth](https://wwebjs-website.vercel.app/guide/your-application/authentication/local-auth));
  Google blocks sign-in from automated browsers, so the owner signs in by hand once in a profile an agent reuses later
  ([Google](https://support.google.com/accounts/answer/7675428)); Playwright MCP keeps a persistent profile with
  `--user-data-dir`, or runs `--isolated` ([options](https://playwright.dev/mcp/configuration/options)).

## Decision
1. **`@fleet/vault`** (level 1): named secrets encrypted with AES-256-GCM (Node's crypto, a random 96-bit nonce per
   write, the name and the `agents` flag as additional data, so a flag flipped in the file fails closed) under a 256-bit
   master key. The key lives in the OS keychain (`@napi-rs/keyring`:
   DPAPI on Windows, Keychain on macOS, Secret Service on Linux); where there is none, or `FLEET_VAULT_KEY=file`, in
   `<hub data>/vault.key` (mode 0600), and the hub says so. Ciphertext lives in `<hub data>/vault.db`; once it exists
   no new key is ever made (a keychain out for a moment must not leave a second key): the vault stays closed and says why.
   A row whose flag does not match the sealed one is listed as tampered, with the sealed flag, and reads nothing until
   the owner replaces it, nor is granted to a session; a replace starts from the sealed flag. A `vault.db` written before the flag was sealed (only
   on the `vault` branch, never on main) does not open: each of its rows lists as tampered.
2. **The owner** adds, lists, reveals and deletes secrets on the web (owner-only routes). A list carries names and notes,
   never values; a reveal shows one value at a time (it asked for the password again until ADR-013 removed the password), served `no-store`. A value that looks like a
   Claude credential (`sk-ant-…`) is refused (P-3).
3. **Agents.** Each secret has `agents` (default on). The supervisor lists and reads those (`vault_list`, `vault_read`);
   those routes are the supervisor's alone (the owner reads a value only by reveal).
   A worker gets the secrets the owner (or the supervisor, among `agents` ones) grants it at spawn: the hub issues a
   per-session vault token (stored hashed), the node puts `FLEET_VAULT_URL` and `FLEET_VAULT_TOKEN` in that session's
   environment and names the secrets in its system prompt, and the session reads one with
   `GET /api/vault/session/:name?raw` into a shell variable in the command that uses it, never echoed. The token reads
   only the names granted to that session, and dies with it; while the session's node has not reported in, it reads
   nothing (503).
4. **Never logged:** values and tokens are not in audit data, events, logs or errors; audits carry the name and actor.
5. **Session browsers.** A session may have a browser: `{profile: name}` (a persistent profile in
   `<node data>/browser-profiles/<key>/`, the key being the name case-folded with a trailing dot dropped, one rule in
   `@fleet/protocol` for the node and the hub, so `Work` and `work` are one folder and one record; for logins such as WhatsApp Web or one per Gmail account) or
   `{profile: null}` (isolated, nothing kept). The node adds the official `@playwright/mcp` server to that session's
   MCP config. Its Chromium is a child of the session's `claude`, so stopping the session ends it (O-7). One live session
   per profile per node: a second is refused before spawn (a profile is locked by its browser).
6. **Logging in** is the owner's, by hand, once per profile: a session with that profile opens the site headed on the
   node's screen, the owner signs in (scans the QR), and later sessions reuse the profile.
7. **Profiles and agents** (after the security review, 2026-12-17): a profile holds live logins, so the hub keeps a
   record per node and profile (names case-folded, as folders compare), made on first use with `agents` off. The
   supervisor may start a session with a named profile, or hand off (relaunch) one that has it, only when the owner has
   opened that profile to agents on the Vault page (one click, UX rule 9); an unknown profile is refused too, an isolated browser is always allowed.
   The hub records who chose each session's profile (the owner or the supervisor), tied to the one spawn that asked
   for it: that spawn has a random id (the page's own, else the hub's), the node keeps it with the session, and a session from a spawn the
   hub got no answer to takes that spawn's chooser only by that id (within the 120 s the profile stays held); one with
   no match counts as the supervisor's (after the second review, 2026-12-17: a record per profile let one spawn's
   chooser pass to another's session). A session the supervisor chose a profile for is never relaunched onto it while
   that profile is closed: not by her handoff, and not by the hub's own relaunches (a rotation's handoff, the keeper's
   move), which leave the session as it is and log why. A profile the owner chose is the owner's choice, kept by
   rotations. Closing a profile does not stop a live session: it keeps running with the profile until stopped (a node
   restart that resumes it counts as running on, as it gains no new access), and the Vault page names that session (a
   link) so the owner can stop it.
   The supervisor may not hand off a session that holds a secret closed to agents either (the owner granted it).
   A drive grant on a session (or "Lysica drives every worker") lets the supervisor drive any live owner session, its
   browser profile included: that is the owner's decision to make on that switch, not something these rules stop.

## Alternatives rejected
- **Handles only (the model never sees a value):** the safest shape (1Password, Stagehand), but the owner asked that
  agents can use secrets arbitrarily (scripts, CLIs). The `agents` flag and per-session grants bound it instead.
- **A passphrase-unlocked vault:** locked after every restart of an always-on hub; the keychain unlocks with the
  owner's login. A passphrase can be added later as a second wrap of the same key.
- **Secrets as environment values sent at spawn:** they would cross the protocol and sit in the node's state to survive
  a resume; a token keeps values on the hub and is revoked by ending the session.
- **`storageState` files for logins:** WhatsApp's pairing lives in IndexedDB and more; a whole profile is what works.

## Consequences
- New owner-only routes and a new credential class (the session vault token: reads granted names, nothing else). Both are
  security-reviewed (Law 2).
- A session reads its secrets from the hub its node reaches (`FLEET_VAULT_URL` is built from the node's `FLEET_HUB_URL`),
  over the same channel as the node's own token: a node on another computer should reach the hub over `wss://` or a
  tailnet, or secret values cross the network in the clear.
- **Granting a secret to a session exposes it to whatever can read that session**: its screen and transcript, the
  supervisor (which reads any session's screen), and other sessions on the same node (the node's `state.json` holds the
  session's vault token). `agents` off keeps a secret from the supervisor's own reads and grants, not from a session
  the owner gave it to; the Add/Replace dialog says so. The read command keeps the value off the terminal, but a
  session can still print it: grants are the owner's control, and the audit shows every read. Its
  Playwright MCP server inherits the same environment (the vault variables included); it is the session's own child,
  and the session's shell can read them anyway. The read command keeps the token off any process's command line
  (`printf … | curl -H @-`), so `ps` and `procs.json` never show it.
- A profile name becomes a folder: Windows' reserved device names and a trailing dot are refused as names everywhere.
- Browser profiles are as sensitive as passwords. On Windows Chromium encrypts cookies with DPAPI; on Linux and macOS
  Playwright's Chromium uses a basic or mock keychain, so a profile at rest is protected only by the node user's file
  permissions. Encrypting idle profiles is not done here.
- The node machine needs a browser for `@playwright/mcp` (Chrome by default, or `FLEET_BROWSER`).

**Wrong if:** an audit event, hub log or node log ever contains a secret's value or a vault token; or the supervisor's
own routes (`vault_read`, `GET /api/vault/agent/:name`) return a secret whose `agents` flag is off; or a session token
reads a name not granted to its session; or the supervisor starts a session with a named browser profile the owner has
not opened to agents, or the hub relaunches a session the supervisor started onto a profile the owner has closed since (by a rotation's handoff or the keeper's move; a node restart resuming a session that was running is not a relaunch). (What a granted session does with a value, and who reads that session, is outside this: see
Consequences and [the threat model](../standards/threat-model.md).)
