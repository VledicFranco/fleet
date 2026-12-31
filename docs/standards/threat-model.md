# Fleet's threat model

What can go wrong with Fleet, what stops each threat today and the file or test that holds it, which decision accepts
the rest, and what must be true before Fleet holds an outside login or moves money (task O-1). It holds the threats and
their evidence. Each rule it cites keeps its own home: auth in [`docs/spec.md`](../spec.md) «Auth» and ADR-013, the
cluster's walls in [kubernetes.md](kubernetes.md) «What keeps it safe», Docker's in
[`deploy/docker/README.md`](../../deploy/docker/README.md) «Security», the gate's known gaps in ADR-007.

**Where Fleet stands.** The VPN is the wall, and whoever passes it is the owner: any process that reaches the hub's port,
under any user of any of the owner's computers, gets the owner's cookie from `POST /api/login`
(`packages/hub/src/api/server.ts#issueCookie`, ADR-013). So a session steered by a page it read can release any commit
onto every computer (T-1), send Lysica prompts the hub records as the owner's (T-3), and reveal every vault value, the
plugins' tokens included (T-12). Fleet already keeps one login that could write as the owner, WhatsApp's linked-device
keys (A10), every session can reach the owner's other credentials on its computer (T-29), and a session steered by a
page can send whatever credential it holds to any host (T-33). The owner accepted eleven
risks on 2026-12-22, each until its task ships (ADR-026): nothing stops ten of them today, and the eleventh, T-19 (b), is
closed (H-20). ADR-028 accepts one more, T-5 (b), a forged answer to a card of
Lysica's, until a credential got without the owner's enrolled device can answer no card (O-2's AC-5), and ADR-030 another, T-5 (c), a forged
grant of a standing rule (H-10), within the rule's limits and with no day named on which that ends. [Open risks](#open-risks)
lists what nothing stops and no decision accepts: now none. [Before an outside login or
money](#before-an-outside-login-or-money) lists what changes that.

How to read it: code is cited as `path#anchor` (a symbol or string the file holds), a test by its file and its exact
title, a decision by its ADR, the part of it that decides, and who accepted it. A claim that something is missing cites,
where it can, `path#!text`: text the file must not hold, which the fix would add. A quoted part of a decision is words
it holds once, outside its Context, the alternatives it rejected and the tasks it leaves open, that do not leave the
risk to this document. A risk nothing mitigates and no decision accepts is a case of its own, which says «no decision
accepts it» and holds no evidence, so that evidence for a risk beside it cannot pass it; [Open risks](#open-risks)
lists each such case, and the test fails on each until the owner decides it. A case whose only evidence is ADR-026,
ADR-028 or ADR-030 is one nothing stops yet.
`tools/docs/threat-model.test.mjs` checks that every citation resolves; a task ID (`A-15`, `#222`) it checks by its
shape only. Whether the roadmap has that task and the task holds what the line says, whether the cited code still does
what the line says, every claim of a missing thing that has no `#!` citation, and a risk the text leaves open in other
words, only review checks ([How to keep it](#how-to-keep-it)). ADR-007's known gaps are left open where a threat names
them, as ADR-007 leaves them to whoever builds A-2: whether one needs
a case of its own the reviewer judges, and the owner at the release.

## Assets
| # | Asset | Where it lives | What protects it today |
|---|---|---|---|
| A1 | The owner's Claude accounts and their login state | each account's config dir: `<node data>/accounts/<id>`, made 0700, or an adopted dir used as it is (`packages/node/src/accounts/dirs.ts#prepareAccountDir`) | P-3: Fleet never reads, stores or forwards it; login state comes from `claude auth status` alone (`packages/claude/src/cli.ts#authStatus`); Claude's credential variables reach no session, build, plugin child, embedding child or process the keeper runs (`packages/protocol/src/keeper.ts#CLAUDE_CREDENTIAL_ENV`). Two helpers inherit their parent's environment whole: the node's `ps` (`packages/terminal/src/proctree.ts#!env`) and the keeper's `git rev-parse` at its start (`packages/keeper/src/main.ts#'rev-parse'`), so a variable set in the shell that starts a keeper, or a node without one, reaches them (N-12). The node's readers of the computer's load and its git get an environment of their own (`packages/node/src/resources/windows.ts#SystemRoot:`, `packages/node/src/workdirs/git.ts#gitEnv`) |
| A2 | Fleet's own secrets: the node token, the API token, the owner token, the cookie secret, and each session's hook secret | `<hub data>/secrets.json`, 0600 (`packages/hub/src/auth/auth.ts#loadSecrets`), or the `FLEET_*_TOKEN` variables. The API token also reaches Lysica's computer at each spawn (`packages/hub/src/fleet/keeper.ts#apiToken`) and lies in her `mcp.json`, 0600 (`packages/node/src/session/managed-session.ts#mcpConfigFile`), and the node's `state.json`. The hook secret lies in each session's `settings.json`, written with no mode in a folder made with no mode (`packages/node/src/session/managed-session.ts#settingsFile`), and on the command line of the SessionStart, SessionEnd and statusline relays (`packages/claude/src/launch.ts#buildSessionSettings`). Every backup the owner takes holds `secrets.json`, `fleet.db` and `memory.db` in clear and the passwords of the datastores' users as hashes, and never the vault's key file (`tools/k8s/backup-in-pod.mjs#isKey`); a key somebody wrote into one of the hub's databases is in it, and the backup says so (`tools/k8s/backup-in-pod.mjs#stage`); the datastores' dumps are not searched for one | file modes; a backup's folder is its user's alone, by access list on Windows (`tools/k8s/backup.mjs#onlyMine`); stripped from every session's environment (`packages/claude/src/launch.ts#STRIPPED_ENV`) |
| A3 | Other keys: `GEMINI_API_KEY` | the hub's environment alone (`packages/hub/src/parts.ts#GEMINI_API_KEY`) | stripped from sessions, kept from builds by an allowlist (`packages/keeper/src/rules.ts#buildEnv`) and from plugin children (`packages/hub/src/plugins/child.ts#bareEnv`) |
| A4 | The vault: the owner's secrets that are not Claude's | `<hub data>/vault.db`, AES-256-GCM with the name and the `agents` flag sealed (ADR-010 §1); its key in the OS keychain or in `vault.key`, 0600 (`packages/vault/src/keys.ts#fileKeyStore`, `packages/hub/src/parts.ts#vault.key`). In a container the key is a file beside the database (`deploy/helm/fleet/templates/hub.yaml#FLEET_VAULT_KEY`, `deploy/docker/entrypoint.sh#FLEET_VAULT_KEY`), as ADR-012 decision 4 and its Consequences accept | owner-only routes; a session's vault token kept only as its SHA-256 (`packages/hub/src/vault/grants.ts#hashToken`) |
| A5 | Browser profiles: live logins such as WhatsApp Web or a mailbox | `<node data>/browser-profiles/<key>/`, 0700 (`packages/node/src/browser/server.ts#browserServer`) | closed to agents until the owner opens one (ADR-010 §7); at rest on Linux and macOS, only the file mode (ADR-010 Consequences) |
| A6 | Sessions and their terminals: PTYs, screens, transcripts, typed keys | the node daemon; `state.json`, `procs.json` and the outbox, 0600 (`packages/node/src/store/state.ts#saveState`, `packages/node/src/store/procs.ts#writeProcs`, `packages/node/src/link/outbox.ts#writeJsonAtomic(this.file,`), and `removing.json`, the worktrees being removed (`packages/node/src/daemon/worktrees.ts#removing.json`), and each session's `marks.json`, which has no words (`packages/node/src/session/marks.ts#writeJsonAtomic(this.file()`); `state.json` holds each session's vault token | arbitration (`packages/hub/src/rules/arbitration.ts#arbitrate`); the hub keeps no typed key (T-19) |
| A7 | The hub's store and memory | `fleet.db` (events, audit, settings, tasks, decision cards, outside events, plugin state, and the list of the owner's accounts outside Fleet: names, what each is for, and in which browser its login is, never the login, `packages/hub/src/connections/browser.ts#connections.browser`) and `memory.db` (every prompt and reply for 180 days, ADR-007 Consequences), made with no file mode in a data dir made with no mode (`packages/hub/src/store/db.ts#fleet.db`, `packages/hub/src/store/db.ts#!0o`, `packages/hub/src/parts.ts#memory.db`) | in clear on disk; the memory and the event door redact text shaped like a secret before they keep it, while the event log keeps prompts and replies as they came (T-26); the free cookie reads the list of accounts and can write what one is for, which Lysica then reads as the owner's words (T-3, ADR-031) |
| A8 | The owner's decisions and rules | decision cards and their answers (`packages/hub/src/cards/desk.ts#readCard`), grants and switches (`packages/hub/src/rules/arbitration.ts#DRIVE_ALL`, `packages/hub/src/api/release.ts#SUPERVISOR_RELEASES`), suggestions, facts the owner wrote, the owner's triage of events, the domains file (`packages/hub/src/domains/file.ts#HUB_EXIT_REFUSED`), the persona | owner-only routes (`packages/hub/src/api/server.ts#humanOnly`), answering a card among them, so whoever holds the free cookie can answer one (T-5); making one is the owner's too, and Lysica's for herself alone (`packages/hub/src/cards/desk.ts#askAsLysica`); a card that moves money is refused until H-11 (`packages/hub/src/cards/rules.ts#card.data.money`); a standing rule is granted on an owner-only route too, so with the free cookie as well (T-5 (c)), covers only acts of a closed list and has a limit (`packages/protocol/src/rules.ts#RULE_KINDS`, `packages/hub/src/standing-rules/rules.ts#whyAsk`) |
| A9 | The event door's inbox | a table of `fleet.db`, unique on source and key (ADR-020 §5) | a signature on its one route, redaction, caps (ADR-020 §6-7) |
| A10 | The plugins' connections | tokens in the vault as `plugin.<connection>.<field>` (`packages/protocol/src/names.ts#pluginSecretName`, `packages/hub/src/plugins/store.ts#saveSecret`): Slack's user token, GitHub's token, Google's client secret, a calendar's secret iCal address. WhatsApp's linked-device keys, which could write as the owner, lie in sealed plugin state in `fleet.db`, not in the vault (`packages/plugin-whatsapp/src/hub/keep.ts#KeyRow`); what opens that seal is the vault entry `plugin-key.<connection>` (`packages/protocol/src/names.ts#pluginKeyName`), which the reveal route hands to the free cookie (T-12) | read-only scopes, a host allowlist, a child process under Node's permission model (ADR-017 §5, §9) |
| A11 | Fleet's code and releases | the checkout; `<keeper data>/releases/<sha>/`; the release repository, which on a bare install is the checkout itself (`packages/keeper/src/main.ts#FLEET_KEEPER_REPO`) | the supervisor releases only the release branch's tip, with the owner's switch on (ADR-006 §5); ADR-006 leaves writes to the disk as the owner's user to this document (T-4, T-29) |
| A12 | The datastores: MongoDB and Postgres | their passwords are in their URLs (`deploy/helm/fleet/templates/hub.yaml#FLEET_MONGO_URL`; ADR-012 §4-5) | the URLs are stripped from sessions (`packages/claude/src/launch.ts#FLEET_PG_URL`); only the hub reaches the stores (`deploy/helm/fleet/templates/policy.yaml#stores-for-the-hub-only`) |
| A13 | The owner's other credentials on every computer a node runs on: SSH keys, `gh` and cloud logins, git credentials, other apps' tokens, every variable in the node's environment that the strip list does not name (a `GH_TOKEN`, a cloud key); and each account's claude.ai connectors and folder MCP servers | the owner's user profile and the node's environment, which every session inherits apart from the names `packages/claude/src/launch.ts#STRIPPED_ENV` lists; the connectors load into every session but a sealed reader (`packages/claude/src/launch.ts#--strict-mcp-config`) | nothing of Fleet's (T-29) |

**On Windows, file modes do nothing:** the code skips `chmod` there (`packages/node/src/util.ts#writeJsonAtomic`,
`packages/node/src/browser/server.ts#chmodSync(d,`), and the hub warns about its key file (`packages/hub/src/parts.ts#openVault`).
What protects A1, A2, A4, A5 and A6 there is the user profile's inherited ACL, while the data dir sits inside the profile.

## Actors
| Actor | Credential, as the hub decides it | Reach |
|---|---|---|
| The owner | actor `human`, credential `actor`: the `fleet_session` cookie (HMAC, HttpOnly, SameSite=Strict, 30 days), free from `POST /api/login` (`packages/hub/src/api/server.ts#issueCookie`), or the owner token (`packages/hub/src/auth/auth.ts#ownerToken`) | every route, owner-only ones included |
| Lysica, the supervisor | actor `supervisor`, credential `actor`: the API token, one for every supervisor session (`packages/hub/src/auth/auth.ts#apiTokenForSupervisor`) | every route that is not owner-only (403, `packages/hub/src/api/server.ts#humanOnly`), arbitrated (`packages/hub/src/api/common.ts#guard`), gated in shadow (`packages/hub/src/api/common.ts#shadowGate`), within the budget (V-4). The header her tools send (`packages/hub/src/api/server.ts#MCP_HEADER`) opens nothing: without it, what the hub serves her counts as outside text. Whatever reads her `mcp.json` (any session on her computer, as ADR-007's known gaps say) holds her token and, through `POST /api/login`, every route |
| The hub itself | actor `system`: its notes, its rotations, and whoever presents a `vault-session` or `signature` credential (`packages/hub/src/api/server.ts#vaultSession`) | what its own code does |
| Workers | none toward the hub but a session's vault token on its one route (`packages/hub/src/api/router.ts#Credential`); any worker can still `POST /api/login` (ADR-013 Consequences) | its shell and tools, its granted secrets, whatever the node's user can read |
| Hidden readers (`account.read`) | none: `--tools ""`, `--strict-mcp-config`, `--disable-slash-commands` (`packages/claude/src/launch.ts#--disable-slash-commands`) | words in, words out (ADR-017 §10); the hub cannot open them (`packages/node/src/daemon/rpc.ts#sealed`) |
| Nodes | the node token, one for all nodes, on `/ws/node` (`packages/hub/src/api/server.ts#checkNodeToken`) | report sessions, hook events and accounts, their own or another node's (T-2); run every RPC the hub sends |
| The page | the cookie, on `/ws` with its Host and Origin checked (`packages/hub/src/auth/auth.ts#browserWsAllowed`); the plugin faces that run inside it (`packages/web/src/plugins/registry.ts#FACES`) | the owner's actions; every broadcast, audits included (`packages/hub/src/fleet/hub.ts#broadcast`) |
| Outside senders | a Standard Webhooks signature, credential `signature`, on `POST /api/webhooks/:origin` alone (`packages/hub/src/api/webhooks.ts#signature`) | have an event kept, nothing else (ADR-020 §7) |
| Plugins | none: code in the hub's process with the context it is handed (`packages/plugin-kit/src/context.ts#PluginContext`), and a child process for a library that holds a socket (`packages/hub/src/plugins/child.ts#runChild`) | read the owner's accounts; draw cards; give Lysica tools |
| A hostile process as the owner's user or the node's uid | that user's files and processes | `secrets.json`, `vault.key`, `mcp.json`, every session's hook secret, `/proc/<pid>/environ`, every account dir; `POST /api/login` |
| A hostile process as another local user | none of Fleet's; loopback is open to every user of a computer, so it reaches the hub's port wherever the hub runs there | `POST /api/login`, and with it every act of the owner's (T-4); on Linux and macOS, also the files Fleet makes with no mode |
| A repository or page a worker reads | none: its words reach a session, and through it Lysica | steer a worker's tools; steer Lysica through screens and replies (ADR-007 Context) |
| Model and API providers | the owner's accounts and the Gemini key; Open-Meteo gets no key | receive session text; a session that goes on under another of the owner's accounts sends that account's organization its whole conversation, and Claude Code's question before it does is turned off (`packages/claude/src/launch.ts#CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG`; ADR-036): a rotation chooses that account by its room alone, no domain is asked, and the session's page says as it starts that the login is another one (`packages/node/src/session/managed-session.ts#session.login.changed`); Gemini gets studio text and, opt-in, memory text to embed (ADR-007 §3); Open-Meteo gets the owner's place, rounded to two decimals (`packages/hub/src/time-place/open-meteo.ts#URL_BASE`), and the hub's network address, about once an hour, only once the owner names it as the weather's source (ADR-027 §1-2) |

## Trust boundaries
Keyed by the names `/auto-boundary` uses, plus the ones it does not have. A change to a boundary re-reads the threats
its row names.

| Boundary | What crosses it | Enforced by | Spec | Threats |
|---|---|---|---|---|
| `vpn` | anyone's packets to the hub's port | the hub binds 127.0.0.1 by default (`packages/hub/src/config.ts#FLEET_HUB_HOST`), and so does the keeper (`packages/keeper/src/main.ts#FLEET_HUB_HOST`); Docker publishes on 127.0.0.1 (`deploy/docker/compose.master.yml#FLEET_BIND`), k3d too (`tools/k8s/cluster.mjs#prodPort`); `tailscale serve`. Loopback is no wall between the users of one computer | ADR-013; [`docs/hosting.md`](../hosting.md) §1 | T-1, T-4, T-5 |
| `api` | the page's REST calls and `/ws` | `packages/hub/src/auth/browser.ts#browserRefusal` (DNS rebinding, another origin, a form); the cookie (`packages/hub/src/auth/auth.ts#cookieValid`); `/ws` (`packages/hub/src/auth/auth.ts#browserWsAllowed`); no framing, and a script policy against injected scripts (`packages/hub/src/api/http.ts#content-security-policy`) | spec «Auth», «REST API», «Browser WebSocket» | T-5, T-6, T-16, T-19 |
| `supervisor` | the REST API with the API token, from the `fleet_*` tools (`packages/mcp/src/client.ts#FleetClient`) | actor `supervisor` (`packages/hub/src/auth/auth.ts#apiTokenForSupervisor`); owner-only routes (`packages/hub/src/api/server.ts#humanOnly`); arbitration (`packages/hub/src/rules/arbitration.ts#arbitrate`) through `packages/hub/src/api/common.ts#guard`; the gate in shadow (`packages/hub/src/rules/supervisor-gate.ts#conversationTaint`); her yes taken only to a question a read showed her (`packages/hub/src/rules/asked.ts#blindRefusal`), and her keys and prompts only where the session's screen takes them (`packages/hub/src/rules/asked.ts#keysRefusal`, `packages/node/src/session/hers.ts#refusesKeys`); her status tools answering states only (`packages/protocol/src/supervisor.ts#STATES_ONLY_TOOLS`); a decision card made for herself alone and never answered by her (`packages/hub/src/cards/desk.ts#askAsLysica`); a standing rule drafted and taken back by her and never granted, which spares a question and not arbitration (`packages/hub/src/standing-rules/desk.ts#mayDecide`, `packages/hub/src/api/cards.ts#askOrAct`) | spec «Arbitration», «Lysica», «Decision cards», «Standing rules» | T-3, T-5, T-15, T-16, T-19, T-20, T-22, T-23, T-28 |
| `protocol` | node↔hub messages and RPCs on `/ws/node` | the shared token at the upgrade (`packages/hub/src/api/server.ts#checkNodeToken`); the `nodeId` the hello names (`packages/hub/src/fleet/nodes.ts#msg.nodeId`), which the hub writes on each event the link sends, never checking that the session the event names is that node's (T-2); only a computer's own kinds of event, their actor set by the hub (`packages/hub/src/fleet/intake.ts#ITS_EVENTS`, T-32 (c)); every RPC schema-parsed on the node (`packages/node/src/daemon/rpc.ts#dispatchRpc`) | spec «Node <-> hub» | T-1, T-2, T-27, T-34 |
| `claude` | node↔claude: environment, arguments, hooks, screens | the environment stripped (`packages/claude/src/launch.ts#STRIPPED_ENV`); arguments (`packages/claude/src/launch.ts#buildClaudeArgs`); a per-session hook secret checked by a loopback receiver (`packages/node/src/hooks/receiver.ts#startHookReceiver`); the folder inside the roots (`packages/node/src/workdirs/cwd.ts#resolveCwd`); for a session's own worktree, what a repository's settings may name (`packages/node/src/workdirs/repo-settings.ts#HARMLESS`) | spec «Session lifecycle» | T-4, T-17, T-20, T-22, T-29, T-33, T-34 |
| `session-vault` | a session's shell↔the hub's vault: its vault token on `GET /api/vault/session/:name` | `credential: 'vault-session'` on that one route (`packages/hub/src/api/vault.ts#'vault-session'`); the token kept only as its hash, reading only the names granted to its session (`packages/hub/src/vault/grants.ts#hashToken`), and nothing while its computer has not reported in (`packages/hub/src/vault/grants.ts#reported`) | ADR-010 §3; spec «Vault» | T-2, T-4, T-14, T-33 |
| `plugins` | hub↔a plugin's hub half and its child | the context it is handed (`packages/plugin-kit/src/context.ts#PluginContext`); fetch to the manifest's hosts only (`packages/hub/src/plugins/reach.ts#reach`); its errors held (`packages/hub/src/plugins/guard.ts#AsyncLocalStorage`); the child's flags (`packages/hub/src/plugins/child.ts#childFlags`); G-PLUGIN `[isolation]` (`tools/gates/plugin.mjs#[isolation]`) | ADR-017 §5-9; spec «Plugins» | T-11, T-12, T-13 |
| `page-plugin` | a plugin's face, in the owner's page | G-PLUGIN `[page]`, `[address]` and `[style]` (`tools/gates/plugin.mjs#[page]`), read before the code merges; nothing at run time, for a face is bundled into the page's own code and the page sets no `connect-src` (`packages/hub/src/api/http.ts#!connect-src`); what the gate cannot see is written in [architecture.md](architecture.md) | ADR-017 §4, §6 | T-30 |
| `webhook` | an outside sender's request | `credential: 'signature'` on one route (`packages/hub/src/api/webhooks.ts#signature`), its body left unread by the server (`packages/hub/src/api/server.ts#signed`); the signature (`packages/hub/src/webhook/signature.ts#timingSafeEqual`) | ADR-020 §7; spec «Outside events» | T-7, T-8, T-9, T-10 |
| `keeper` | the keeper↔the builds and processes it runs | builds get an allowlisted environment (`packages/keeper/src/rules.ts#buildEnv`), the hub and node theirs without Claude's credentials (`packages/keeper/src/rules.ts#childEnv`); the release branch's tip read from the remote (ADR-006 §5) | spec «Releases» | T-1, T-21, T-31 |
| `datastores` | the hub↔MongoDB and Postgres | an internal network only the hub joins (`deploy/helm/fleet/templates/policy.yaml#stores-for-the-hub-only`); the URLs stripped from sessions (`packages/claude/src/launch.ts#FLEET_MONGO_URL`) | ADR-012 §4-5; spec «Datastores» | T-4 |

## Threats
Each threat says what stops it (Mitigation, with the code), what proves it (Test), which decision accepts what is left
(Accepted by: the part of the ADR, and who accepted it), the task that closes what is missing (Gap, under [Gaps](#gaps))
and what else is planned. A threat in cases, **(a)**, **(b)**, holds its evidence case by case, and a risk no decision
accepts is a case of its own ([Open risks](#open-risks)). T-1 to T-4 are the four the task requires.

### T-1 The hub as a way to run commands on every node
The hub may spawn a worker with any prompt on any node, type keys as a human (`packages/node/src/daemon/rpc.ts#session.input`),
answer dialogs, adopt any folder as an account's config dir (`packages/node/src/daemon/rpc.ts#adoptConfigDir`), and move
every node to a new release. Whoever acts as the owner on the hub acts on every computer. The node refuses a folder
outside its roots and refuses to open a sealed reader; it does the rest of what the hub asks, its permission mode
included, which is checked on the hub alone (`packages/hub/src/api/sessions.ts#allowedPermissionModes`). The release
chain: `POST /api/release` checks the switch only for a caller that is not the owner, and the owner may release any ref
(ADR-006 §5). On a bare install the release repository is the checkout (`packages/keeper/src/main.ts#FLEET_KEEPER_REPO`),
which holds every agent's local commits. So a steered worker can commit, `POST /api/login`, then
`POST /api/release {"ref": <sha>}`, and every node then canaries that commit (ADR-006 §4). ADR-006's «the supervisor can
deploy what the owner let in, not what a session just wrote» does not hold against a session that logs in as the owner.
- Mitigation: the hub is off the internet by default (`packages/hub/src/config.ts#FLEET_HUB_HOST`, `deploy/docker/compose.master.yml#FLEET_BIND`); a browser's request must come from the hub's own page (`packages/hub/src/auth/browser.ts#browserRefusal`); the actor comes from the credential alone (`packages/hub/src/auth/auth.ts#cookieValid`); owner-only routes answer the supervisor 403 (`packages/hub/src/api/server.ts#humanOnly`); the supervisor is arbitrated (`packages/hub/src/rules/arbitration.ts#arbitrate`) and releases only while the owner's switch is on (`packages/hub/src/api/release.ts#SUPERVISOR_RELEASES`).
- Mitigation: a session's folder must lie inside the node's roots, links resolved (`packages/node/src/workdirs/cwd.ts#resolveCwd`); `bypassPermissions` is refused by the hub's default policy (`packages/hub/src/config.ts#FLEET_ALLOWED_PERMISSION_MODES`); a sealed reader cannot be opened (`packages/node/src/daemon/rpc.ts#sealed`).
- Test: `packages/hub/src/api/login.test.ts` — DNS rebinding: a page calling the hub by its own name gets no cookie, no answer and no socket
- Test: `packages/hub/src/api/login.test.ts` — another origin on the same computer (the same site to the cookie) cannot act with it, nor can a form
- Test: `packages/hub/src/auth/auth.test.ts` — the token decides the actor: the API token cannot claim to be the owner
- Test: `packages/hub/src/api/routes.test.ts` — the owner-only routes are exactly these
- Test: `packages/hub/src/rules/rules.test.ts` — arbitration: the owner always; the supervisor only with drive, never on login or probe, never while the owner types
- Test: `packages/hub/src/fleet/fleet.test.ts` — the supervisor releases only once the owner switched it on; the owner always
- Test: `packages/e2e/tests/platform.spec.ts` — policy: bypassPermissions refused, cwd outside the node roots refused, supervisor cannot do owner-only actions
- Test: `tools/docker/compose.test.mjs` — the hub's page is published on 127.0.0.1 by default
- Test: `packages/hub/src/main.test.ts` — O-15 AC-1: a hub told no address listens on 127.0.0.1 alone
- Test: `packages/hub/src/main.test.ts` — O-15: an empty FLEET_HUB_HOST tells the hub no address
- Test: `packages/hub/src/main.test.ts` — O-15 AC-2: the hub that fleet-keeper runs listens on 127.0.0.1 alone, whatever FLEET_HUB_HOST says: that is the keeper's port
- Test: `packages/keeper/src/main.test.ts` — O-15 AC-2: fleet-keeper told no address holds the hub's port on 127.0.0.1 alone
- Test: `packages/keeper/src/main.test.ts` — O-15: an empty FLEET_HUB_HOST tells fleet-keeper no address
- Test: `tools/k8s/k8s.test.mjs` — O-15 AC-3: every port k3d is told to publish is on 127.0.0.1: the hub's, the test environments', the cluster's API and its registry's
- Accepted by: [ADR-013 Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Accepted by: [ADR-006 §5](../decisions/ADR-006-canary-releases-through-fleet-keeper.md) (the owner)
- Accepted by: [ADR-005 §3](../decisions/ADR-005-lysica-the-commander.md) (the owner)
- Gap: N-9, O-2

### T-2 A compromised node
A node holds the shared node token, every session it runs with their vault tokens (`state.json`), every account login
under its data dir, Lysica's API token when she runs there, and her hook events. Two cases, by whose sessions it reaches.

**(a) Its own computer's.** Only a holder of the node token joins at all; whoever holds it, a session on that node
among them, has what that node holds. In a container ADR-012 accepts that a session has the node's full rights, the
token included; on a bare install the node runs as the owner's user, and what a session reads there is T-29 (b).
- Mitigation: a wrong token is refused at the upgrade (`packages/hub/src/api/server.ts#checkNodeToken`); every message is schema-checked (`packages/hub/src/fleet/intake.ts#safeParse`); a vault token reads nothing while its session's computer has not reported in (`packages/hub/src/vault/grants.ts#reported`); arbitration and the budget still bind the API token.
- Mitigation: what it says a restart cut has the hub type only words of Fleet's own, and only into a session of that computer (`packages/hub/src/cuts/cuts.ts#e.nodeId`); the cards it can cause leave half the places to every other question (`packages/hub/src/cuts/rules.ts#ASKED_AT_ONCE`).
- Test: `packages/e2e/tests/platform.spec.ts` — a node with the wrong enrollment token is rejected and never joins
- Test: `packages/hub/src/api/cuts.test.ts` — nobody stopped by the owner, whose task ended, that knows nothing of its work or has other work is told anything, nor one another computer speaks of
- Test: `packages/hub/src/api/cuts-bounds.test.ts` — a computer whose clock is hours off starts nothing a third time: each cut is timed by its clock and by the hub's
- Test: `packages/hub/src/api/vault.test.ts` — a session token answers 503, not a value, while its session's computer has not reported in
- Accepted by: [ADR-012 Consequences, «A session has the node's full rights»](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (the owner)

**(b) Another computer's.** A node needs no other node's id to speak for another computer's sessions: the hub writes
the link's own node id on each event the link sends, but checks that the session the event names runs on that
node only for what Claude writes and what ends that (T-3): a prompt taken, a turn's end, and that its claude was started, could
not be, or ended (`packages/hub/src/fleet/hub.ts#this.prompts.signed(nodeId,`). It takes a session's report or its removal
from any node (`packages/hub/src/fleet/hub.ts#this.setSession(m.session)`).
The report is kept whole, the session's `nodeId` included, so it also moves that session onto the reporting node: the
hub then sends that node the session's input, answers, prompts and images (`packages/hub/src/fleet/hub.ts#this.rpc(s.nodeId,`),
Lysica's digest when she is that session (`packages/hub/src/digest/digest.ts#forStart`), and, when her keeper next
revives her, her API token (`packages/hub/src/fleet/keeper.ts#'session.revive'`). Lysica's taint is read from her
session's events, whichever link sent them
(`packages/hub/src/api/common.ts#conversationTaint(hub.db.sessionEvents(x.id,`). So any node, under its own id, can send
a fresh start for her session on another computer and reset her taint. Only a forged prompt is caught: the hub names a
sender only for words it sent her itself (`packages/hub/src/fleet/prompts.ts#this.taken(e.sessionId,`), so a prompt
that the computer her session is on makes up counts as outside text, and one from any other computer is not taken while
the hub has her session on that one. That refusal works for a node that claimed a session, too: the prompts and ends
that the session's true computer tells are dropped, with no line in the log, until it reports the session again.
All of this comes from reading the code, not from a run. That is one of two ways to take another computer's sessions;
the other is a hello: whoever holds the node token can say hello as any node, and the hub takes the `nodeId` the hello
names and closes the link it had (`packages/hub/src/fleet/nodes.ts#this.conns.get(msg.nodeId)`). An impostor then gets
Lysica's API token at her next spawn or revive there (`packages/hub/src/fleet/keeper.ts#apiToken`), the vault tokens of
the sessions spawned there, and the link itself. ADR-007's known gaps name only a worker that forges her fresh start on
her own computer (T-4 (a), (b)); ADR-012 accepts a session's reach of its own node, not one node's token speaking for every
other. The owner accepts it until O-17 (the sessions), O-2 (the hello) and A-22 (her token) ship.
- Accepted by: [ADR-026 §1](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-2, A-22, O-17
- Planned: A-2

### T-3 A repository or page that steers the supervisor through screen text
Lysica reads worker screens and replies, which a repository or a page can shape, and she can type into sessions (ADR-007
Context). Since A-3 those words reach her from the session tools only through two fenced reads, which count; her status
tells states, counts and identifiers. Three ways round that are ADR-007's known gaps: an MCP server on her computer
older than the hub, a name or a line that passes the guard and is still words somebody chose (a session's name or folder; an
account's name and the 160 characters that say what it is for, which `fleet_connections` gives her as the owner's words and which stay
until the owner changes them, `packages/hub/src/connections/rules.ts#placeAsked`), and an error of a node's, which her acting tools pass on whole. Every mitigation below guards against steering *text*, not against a
steered session with a shell: such a session gets the owner's cookie (ADR-013), and the prompts it sends Lysica with it
are recorded as the owner's (`packages/hub/src/fleet/prompts.ts#sentBy`). Those prompts do not taint her conversation,
arbitration passes the owner always (`packages/hub/src/rules/arbitration.ts#arbitrate`), and by typing as the owner the
session can keep her out of a session with a 409. That last point comes from reading the code, not from a run. A worker
on her computer can also forge her fresh start, which resets her taint (T-4). ADR-005's Consequences name a
prompt-injected supervisor and leave it to this document («RFC O-1 … should cover it»), so they accept none of it.
- Mitigation: worker text counts as outside text and the gate audits what it would hold (`packages/hub/src/rules/supervisor-gate.ts#conversationTaint`, `packages/hub/src/api/common.ts#shadowGate`); a prompt's sender is the credential that sent it through the hub (`packages/hub/src/rules/supervisor-gate.ts#promptIntegrity`); Fleet's notes go only into an empty box (`packages/node/src/session/note.ts#NoteGuard`); her status tools answer states only (`packages/protocol/src/supervisor.ts#STATES_ONLY_TOOLS`), an older MCP server's reads of the fleet's state count as outside text (`packages/hub/src/api/common.ts#countUnfilteredRead`), and outside text is fenced in tool answers (`packages/mcp/src/fence.ts#fenced`, `packages/mcp/src/events.ts#fleet_events`, `packages/hub/src/plugins/rules.ts#answerText`); under observe her prompt becomes a suggestion (`packages/hub/src/rules/arbitration.ts#suggest`).
- Mitigation: Fleet has her read workers unasked, day and night (ADR-038): its note holds ids, states and Fleet's own words alone (`packages/hub/src/idle/words.ts#standingNote`), gives no power, and stops after five rounds and at its limits (`packages/hub/src/notes/notes.ts#NOTE_LIMITS`); how the owner wants workers managed counts only with their credential, for the words they read (`packages/hub/src/idle/preferences.ts#WorkerPreferences`), and towards asking them less no yes to a worker's permission question ever counts, nor one on a card whose `act` is money, a message, a login or what cannot be undone (`packages/hub/src/idle/decisions.ts#DecisionRuns`). Whether a card has such an act only she says: a yes to have a worker go on, on a card that names none, does count, and so does a suggestion of hers the owner sent, whatever it asked. That is why the words Fleet then proposes name those four as still theirs, and count only with their tap.
- Mitigation: Fleet has her read a worker's work as its task ends too (ADR-041): that note holds numbers, outcomes, tries and closed words alone (`packages/hub/src/tasks/words.ts#endedNote`), gives no power, and is made for a task she filed that ended, 60 a day (`packages/hub/src/rules/tasks.ts#TASK_LIMITS`), typed three times at most where it does not go in, and then with the next one or once for each turn of hers that ended since (`packages/hub/src/tasks/told.ts#TaskTeller`). Filing failed work again makes the next note, so a chain could run unseen: the note has her ask the owner after two failures, which nothing enforces, and those 60 bound it. What she then tells the owner is in her words, and can hold what a worker wrote.
- Mitigation: a card of hers that names a worker stands for the hub's own question about it, which is then not asked, or taken back (ADR-042): by the typed field alone, on a card her credential made (`packages/hub/src/rule-ports.ts#names`), for a worker that runs (`packages/hub/src/api/cards.ts#aboutOne` where she names it, `packages/hub/src/standing-rules/desk.ts#worker` where the hub takes it from her act), never by a word on a card or by a session's name. So she can keep the hub's question from the owner for as long as her card waits, 30 days and 5 cards at most; the owner has her card about that worker in its place, which says what its yes is to, and that the hub took its own back is on the log.
- Mitigation: what a worker's Claude writes in its turn (ADR-043) goes to the owner's pages alone: her routes leave it out (`packages/hub/src/api/common.ts#WORDS_KEPT`), and it enters no memory and no digest. The hub takes it, as it comes and as it is filed, only from the computer that it has the session on (`packages/hub/src/fleet/words.ts#tellsOf`), and takes from no other an event that ends it (`packages/hub/src/fleet/words.ts#takes`), as the pages go by those too; a steered computer can still report another's session as its own, or as removed, and write any other event of it (T-2 (b)). She reads it where she did before, on a worker's screen, which counts. On the page it is text, as an answer is. With it the node is told once more, by the hook that a message's calls are over, what each of these gave: that passes through its memory a second time, and it reads the calls' ids alone and keeps none of it (`packages/node/src/session/words.ts#Words`).
- Test: `packages/hub/src/api/words.test.ts` — a page that opens in the middle of a turn has the words so far; its session's events hold the filed ones for the owner, and for Lysica neither
- Test: `packages/hub/src/api/words.test.ts` — a computer's words are of its own workers alone, also those it files: another one's are neither kept nor shown there, and no event of its ends what is written there now
- Test: `packages/hub/src/tasks/told.test.ts` — A-25 AC-3: no word of the objective, the output, the folder, the key or what its computer said is in the note
- Test: `packages/hub/src/api/idle-desk.test.ts` — ten that stop together are one note that names eight and counts the rest, and holds no word of theirs, their name or their folder
- Test: `packages/hub/src/api/idle.test.ts` — one whose quote only a worker said, or that quotes nobody, is refused, and nothing of it is kept
- Test: `packages/hub/src/api/idle.test.ts` — the owner's tap answers what their page showed: where she linked it to another of theirs meanwhile it is refused, nothing changes, and pages are told to read again
- Test: `packages/hub/src/api/idle-preferences.test.ts` — a yes to what no rule may cover counts towards no preference, whichever step its card names, and ends a run of noes
- Test: `packages/hub/src/api/idle.test.ts` — three yeses to a worker's permission to write to a customer, on cards that name no act, propose nothing
- Test: `packages/hub/src/api/idle-preferences.test.ts` — a card for another step that names no act counts, whatever was asked on it, and so the words proposed say what still takes the owner
- Test: `packages/hub/src/api/idle.test.ts` — no wall moves: with a preference that says otherwise her prompt there is still a suggestion, ending it refused, and the owner typing there wins
- Test: `packages/hub/src/api/idle-one-card.test.ts` — ADR-042: only a card made with her credential that names the worker in `worker` stands for the hub's question: one about another worker, one that names none, and one the owner's credential made leave it standing
- Mitigation: a to-do Lysica keeps for herself (A-13) outlasts the conversation in which something steered her to keep it. Its mark gives no power (`packages/hub/src/workstreams/store.ts#update`); after a `/clear` her digest says that it is hers and holds back its words where she wrote them after outside text (`packages/hub/src/digest/records.ts#workstream`); and her tools say that only the owner makes one, and that one whose words were held back is no order until she has found the owner's own words for it (`packages/mcp/src/workstreams.ts#TODO_DUE`). Nothing enforces those words: the hub cannot tell whose wish a to-do of hers was.
- Test: `packages/hub/src/digest/digest.test.ts` — A-13: the open to-dos stand apart from the workstreams, hers first, so many of them push no workstream out; of one whose words are held back she still reads which, whose and its day
- Test: `packages/mcp/src/workstreams.test.ts` — A-13 AC-1, AC-2: the tool that keeps a to-do says who may make one, how it is confirmed in one sentence, that she does hers and says how it ended, and that she looks before she asks
- Test: `packages/mcp/src/workstreams.test.ts` — A-13 AC-3: what to do when the day of a to-do has come: hers she does, unless the owner never asked for it; the owner's she says once, on one card for all that came together
- Mitigation: her digest quotes no words written after outside text, and counts as a read (`packages/hub/src/rules/supervisor-gate.ts#MEMORY_READ`; ADR-022 §4-5); the switches are off by default; the budget applies, each limit unset by default (`packages/hub/src/config.ts#FLEET_SUPERVISOR_MAX_WORKERS`).
- Test: `packages/hub/src/api/gate.test.ts` — the gate audits a supervisor write made after reading untrusted text, names the action, and lets it go ahead
- Test: `packages/hub/src/api/gate.test.ts` — a fact Lysica keeps after reading untrusted text is stored untrusted, her write is gated, and reading it taints for good
- Test: `packages/mcp/src/states-only.test.ts` — A-3 AC-3: no tool of the states-only list answers with words a worker, a page or a commit wrote in any string field of the walked schemas or the hub's info; names and folders only through asIdentifier, whose known gap is pinned
- Test: `packages/mcp/src/reads.test.ts` — A-3 AC-2: fleet_read_screen and fleet_last_message give a worker's words only between two marks made for that answer, labelled as data, with Fleet's own words apart
- Test: `packages/mcp/src/cards.test.ts` — H-9 with A-3: a card's question, its labels and a name the guard withholds stand only inside the fence, which none of them can close
- Mitigation: what a session's browser shows (W-2, ADR-040) is a page's words: its address and title go to the owner's pages that watch it and are kept nowhere the supervisor reads (`packages/hub/src/views/relay.ts#state`); her read of it is fenced (`packages/mcp/src/tools.ts#fleet_browser_look`) and counts as outside text, the tool being on neither list of the gate's (`packages/hub/src/rules/supervisor-gate.ts#toolIntegrity`); the audit of a read names the browser, never the page (`packages/hub/src/api/views.ts#browser.look`).
- Mitigation: a read of a browser that fails is answered in Fleet's own fixed words, on the node and again on the hub, whatever the browser said of the page: an error is read outside the marks, and Playwright's can quote the page (`packages/node/src/browser/look.ts#LOOK_FAILED`, `packages/hub/src/api/views.ts#LOOK_UNREAD`); the page is read by its own snapshot, which no second `<body>` refuses (`packages/node/src/browser/playwright.ts#page.ariaSnapshot`).
- Mitigation: her read of a browser is judged by what the hub knows of it now, never by a record that may be over: where its computer has not reported since it last linked, or tells of that session, or of the one it joined, in a way the hub cannot read, the owner may have had their hands in it since, so only the owner reads it and its computer is not asked (`packages/hub/src/rules/views.ts#lookRefusal`).
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §7: the supervisor reads no browser on a record that may be over: once its computer tells of that session in a way this hub cannot read, it is the owner's alone to read, also through a session that joined it, known to the hub or not (503), and its computer is not asked
- Test: `packages/hub/src/rules/views.test.ts` — ADR-040 §7: where the hub cannot tell what became of a browser since it last read of it, only the owner reads it: nobody else on a record that may be over, whatever that record says (503)
- Test: `packages/node/src/browser/browsers.test.ts` — ADR-040 §7: a page that cannot be read as text is said in Fleet's own words: what the browser says of it, which can quote the page, is in no answer
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §7: a read that fails is answered in Fleet's own words, to the supervisor and the owner alike: what its computer said of the page, which can quote it, goes nowhere
- Test: `packages/hub/src/api/views.test.ts` — W-2: the owner's page watches a browser over /ws: its computer is told, pictures and words reach the page, and no word of the page reaches the supervisor or the log
- Test: `packages/hub/src/views/relay.test.ts` — W-2: what a browser shows in words goes to its viewers only, from its own computer only; a viewer who comes later gets the latest words and picture
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §7: what a browser shows is read as text by the owner, and by the supervisor from an isolated one; the audit names the browser and holds no word of the page
- Test: `packages/mcp/src/reads.test.ts` — ADR-040 §7: fleet_browser_look gives a page's address, title and content only between two marks made for that answer, with Fleet's own words apart
- Test: `packages/hub/src/rules/views.test.ts` — ADR-040 §7: what fleet_browser_look answers is a page's words: the provenance gate counts a conversation that called it untrusted
- Mitigation: a helper in a session's browser acts in that session: anyone but the owner needs what any act there needs (the drive grant, and no owner at work there), never joins a browser in which a session now listed holds a secret closed to agents (one removed from the list no longer counts, though its login may still be open there: ADR-040, Consequences), and the supervisor starting an ended helper again is judged again, where the session it joined has ended, has no browser just now or cannot be read too (`packages/hub/src/rules/views.ts#hostRefusal`, `packages/hub/src/rules/views.ts#rejoinRefusal`), and one she put into a named profile's browser is started there again by nobody but the owner while that profile is closed to agents, though it runs (`packages/hub/src/fleet/hosts.ts#relaunchRefused`); while the owner holds a browser no yes given through Fleet reaches a browser tool that asks there (`packages/hub/src/rules/views.ts#heldAnswerRefusal`, and the node again; their own keys in that session's terminal are theirs), and a session that joined a browser is refused its close tool, though not its tabs (`packages/node/src/browser/server.ts#playwrightServer`).
- Mitigation: a page names the files it has a session's browser download, into the folder that session reads its pages from: no session of Fleet's takes a file there for the project's instructions when a read names that folder as it is, in another letter case, with a stream's name after it or by a short name of Windows (`packages/claude/src/launch.ts#BROWSER_FILES`; measured on real Claude Code, `docs/spikes/tui-web/results/2026-12-27-planted-rules.md`). A list of spellings is not shown complete: a link to the folder under another name is not covered. A Claude Code started by hand in that folder takes it.
- Test: `packages/claude/src/launch.test.ts` — ADR-040: no session of Fleet, with a browser or without, takes a file in the folder a browser's server writes into for the project's instructions: a page names its downloads, CLAUDE.md among them
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §6: the supervisor starts no helper into the browser of a session she may only observe, nor of one that holds a secret closed to agents; the owner does, and she does once she drives it and the secret is open
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §6: a handoff by the supervisor starts an ended helper again in a browser only as its start would be judged now: not once the owner had their hands in it, nor where she may no longer act, though that session has ended too; the hub's own rotation is held back by none of that
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-010 §7, ADR-040 §6: a helper Lysica put into a browser on a named profile is not started there again once the owner has closed that profile to agents, though it runs: the hub's own rotation leaves it as it is and says why, her handoff is refused, the owner's moves it; once the profile is open again the rotation moves it
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §6: a secret closed to agents keeps her helper out of a browser whichever session in it holds that secret, the one it belongs to or one that joined it, and out of an ended session's too
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-010 §7, ADR-040 §6: a helper is on a profile only where the session it joined is: with that one gone it is in no browser and the hub moves it, though the profile it reported is closed; one this hub merely cannot read is there; and one that works in another's browser itself lends no profile
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-010 §7, ADR-040 §6: the session a helper joined counts as gone only once its computer has reported: a hub that has just started again, and has not heard of that session yet, neither moves her helper onto a closed profile nor starts an ended one unjudged
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-040 §6, P-5: a computer counts as reported before the sessions of its report react: a helper found out of usage in that very report, whose joined session it no longer lists, is moved, and not left for the closed profile of a browser it is no longer in
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-040 §6: Lysica starts an ended helper again neither where the session it joined runs without a browser just now and she may no longer act there, nor where this hub cannot read what that session's computer tells of it
- Test: `packages/hub/src/api/views-moved.test.ts` — ADR-040 §6: Lysica starts a helper in her own browser right after the owner wrote to her: their words are the order itself, not them at work in her session; once they have held her browser it is closed to her, as any isolated one
- Test: `packages/hub/src/api/views.test.ts` — ADR-040: while the owner holds a session's browser no yes is given to a browser tool that asks there, by answer or by keys, the owner's neither (409); a no is taken, and the yes once the browser is handed back
- Test: `packages/hub/src/api/gate.test.ts` — A-3 AC-4: after status reads only, her write goes ahead with no gate.shadow; after one fleet_last_message, the next write is shadowed
- Test: `packages/hub/src/api/gate.test.ts` — A-3 AC-4 across versions: the fleet's state served to an MCP server that does not say it answers states only counts as outside text, so what she keeps or opens next is untrusted and audited; with the header she stays trusted
- Test: `packages/hub/src/rules/supervisor-gate.test.ts` — conversationTaint: prompts never reset it; only a fresh start does; what was read stays read
- Test: `packages/hub/src/rules/supervisor-gate.test.ts` — A-17 AC-3: a prompt is whoever's the hub says sent it; one nobody sent through Fleet counts as text from outside
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2, AC-3: a background agent's report, another session's message and Fleet's note come as prompts, and are never the owner's words; what she writes after one is held back
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2: whoever's credential sent her a prompt is its sender: hers is never among what the owner said
- Test: `packages/hub/src/digest/digest.test.ts` — A-17 AC-3: words written after outside text was read are held back, with the id and the state; so is what no hub recorded
- Test: `packages/mcp/src/tools.test.ts` — tools the provenance gate counts as acting only never answer with text a worker controls
- Test: `packages/e2e/tests/supervisor.spec.ts` — observe-only session: supervisor prompt becomes a suggestion; the owner accepts it in the UI
- Test: `packages/hub/src/api/budget.test.ts` — the supervisor runs at most its workers at once; the owner's are not hers, and one ending frees a place
- Accepted by: [ADR-007 §4](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)
- Accepted by: [ADR-013 Consequences, «Anyone who can reach the hub's port is the owner»](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Accepted by: [ADR-020 Consequences](../decisions/ADR-020-one-door-for-what-happens-outside.md) (the owner)
- Accepted by: [ADR-022 §4-5](../decisions/ADR-022-lysica-starts-with-a-digest-of-fleets-records.md) (the owner)
- Gap: A-22, O-2
- Planned: A-2, A-15

### T-4 A hostile process on the same computer
Six cases, by who the process runs as and what it reaches.

**(a) In a container, as the uid Fleet runs as there.** It reads everything Fleet keeps there, and absorbs every threat
that starts with a file: tokens, the vault's key, `mcp.json`, every account dir, `/proc/<pid>/environ`. A worker can
also forge the hook events of any session on that computer, Lysica's included: it reads that session's secret from its
`settings.json` and posts to the loopback receiver (`packages/node/src/hooks/receiver.ts#startHookReceiver`). A forged
SessionStart from `startup` resets her conversation's taint (`packages/hub/src/rules/supervisor-gate.ts#conversationTaint`),
one from `resume`, `fork` or `clear` says in which conversation of her account's her next start goes on, or that it begins an empty one, and a forged prompt or SessionEnd that it goes on in an earlier one of hers (`packages/node/src/session/conversations.ts#heard`), where such a process can write into her transcript itself,
and forged permission hooks steer which dialog Fleet takes to be standing (T-20). ADR-007's known gaps put this out of
the gate's scope, as OS-level work. It can also open the hub's or the node's debugger by a signal: only the keeper
starts with that closed, and the hub and the node it starts do not get the flag
(`packages/keeper/src/run/child.ts#!disable-sigusr1`). The node sets no listener of its own, so any session in its
container can open the node daemon's debugger, which ADR-012 accepts with a session's full rights. The hub sets one only
when its first plugin child starts; before that, what runs as its uid in its container is the keeper and its builds,
whose dependencies' code T-31 already counts as running with Fleet's rights.
- Mitigation: against careless leaks only, Fleet's secrets are stripped from every session (`packages/claude/src/launch.ts#STRIPPED_ENV`); Fleet passes a session's vault token in its environment, not on the command line it builds (`packages/node/src/daemon/launch.ts#FLEET_VAULT_TOKEN:`), and tells the session to send it through a builtin (`packages/node/src/daemon/launch.ts#vaultPrompt`), an instruction a steered session may ignore; the keeper's own debugger is closed in a container (`deploy/docker/entrypoint.sh#--disable-sigusr1`), and the hub's once its first plugin child starts (`packages/hub/src/plugins/child.ts#noDebugger`).
- Test: `packages/claude/src/launch.test.ts` — per-account config dirs are passed as CLAUDE_CONFIG_DIR; credentials-bearing env is stripped
- Test: `packages/claude/src/launch.test.ts` — a session never inherits Fleet's own secrets: the node and API tokens, the owner's, the datastores' URLs
- Test: `packages/claude/src/launch.test.ts` — a vault grant is never inherited from the node, only passed for the session it was granted to (ADR-010)
- Test: `packages/hub/src/plugins/reach.test.ts` — a child cannot open the hub's debugger by a signal
- Test: `packages/embed/src/embed.test.ts` — the child sees none of the hub's secrets, and a model that cannot load is not retried at once
- Accepted by: [ADR-012 Consequences, «A session has the node's full rights» and its «Debt»](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (the owner)
- Accepted by: [ADR-013 Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: N-10, O-16

**(b) On a bare install, as the owner's user.** The node runs as the owner's user, so every session there is such a
process, and so is any other program the owner runs. It does all that (a) does: reads Fleet's tokens, the vault's key
and every account dir, forges any session's hook events, opens the hub's debugger before its first plugin child and the
node's at any time. It also writes Fleet's releases and the checkout the keeper releases from
(`packages/keeper/src/main.ts#FLEET_KEEPER_REPO`). On the computer of the cluster it reaches production with `kubectl` and the
cluster's kubeconfig (`tools/k8s/kube.mjs#KUBECONFIG`); that `npm run k8s` runs no change by hand until a person allowed it
(`tools/k8s/guard.mjs#whyAsk`) stops an accident, not such a process. What it reads of the owner's other credentials is T-29 (b). ADR-006
names it («Fleet has no sandbox between the owner's sessions and the owner's files») and leaves it to this document
(«the risk is left open here»); ADR-012 covers a container alone. The owner accepts it until N-10 ships.
- Accepted by: [ADR-026 §2](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: N-10, O-16

**(c) As another local user, through the hub's port.** Loopback is open to every user of a computer, on every system, so
it reaches the hub's port wherever the hub runs there, and `POST /api/login` makes it the owner: it can reveal every
vault value, `plugin-key.<connection>` included, release any ref and send Lysica prompts as the owner. ADR-013 weighs
«the owner's devices, and also every process on them», and names no other user of a shared computer, so the owner accepts
this one apart, until O-2 ships: only TM-2 takes the owner's acts from it.
- Accepted by: [ADR-026 §3](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-2

**(d) As another local user, through the files Fleet keeps private (Linux and macOS).** Fleet sets a private mode on
`secrets.json`, `vault.key`, `state.json`, `procs.json`, the outbox, `mcp.json`, account dirs and browser profiles.
- Mitigation: private modes (`packages/hub/src/auth/auth.ts#loadSecrets`, `packages/vault/src/keys.ts#fileKeyStore`, `packages/node/src/store/state.ts#saveState`, `packages/node/src/accounts/dirs.ts#prepareAccountDir`, `packages/node/src/browser/server.ts#browserServer`, `packages/node/src/browser/registry.ts#freshRegistry`).
- Test: `packages/vault/src/keys.test.ts` — the key file: 32 bytes, mode 0600, written through a temporary file, never overwritten, wrong size refused

**(e) As another local user, through what Fleet leaves open (Linux and macOS).** Fleet sets no mode on a session's
folder and its `settings.json` (`packages/node/src/session/settings.ts#writeSettings`), on the node's data dir
(`packages/node/src/daemon/daemon.ts#!0o`), or on the hub's data dir, `fleet.db` and `memory.db`
(`packages/hub/src/store/db.ts#!0o`), so what another user reads of them depends on the home folder's own mode. With
`fleet.db` read, a `plugin-key.<connection>` revealed through the port (c) opens WhatsApp's keys, which write as the
owner (A10). The hook secret is on the relays' command lines, which `/proc/<pid>/cmdline` shows to every user, and the
receiver compares it in ordinary time (`packages/node/src/hooks/receiver.ts#!timingSafeEqual`), so another user can
forge any session's hook events as (a) does. Both chains come from reading the code, not from a run. The owner accepts
it until O-16 ships.
- Accepted by: [ADR-026 §4](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-16

**(f) As another local user, on Windows.** The modes are no-ops (the Windows note under [Assets](#assets)): Fleet's
files are as private as their folder's access list, which Fleet neither sets nor checks, but for a warning when the
vault's key is a file. Inside the user profile, the list it inherits keeps out every other user but the computer's
administrators ([Not covered](#not-covered)). The key sits in the OS keychain (DPAPI) unless `FLEET_VAULT_KEY=file`,
and Chromium encrypts a profile's cookies with DPAPI (ADR-010 Consequences). The test that the hub's debugger is closed
to a child is skipped there, and the guard itself assumes the hub runs on Linux
(`packages/hub/src/plugins/child.ts#noDebugger`). The hub's port is (c).
- Mitigation: the vault's key in the OS keychain by default (`packages/vault/src/keys.ts#keychainKeyStore`), and a warning at start when it is a file (`packages/hub/src/parts.ts#openVault`).
- Test: `packages/vault/src/keys.test.ts` — openKey: keychain by default, the file when there is none (with the reason), an existing file kept
- Gap: O-16

### T-5 Another device or process on the tailnet becomes the owner
Every device and process on the tailnet, and every local user of the hub's computer, reaches the port, and
`POST /api/login` gives any JSON request the cookie (ADR-013). Nothing stops that today: the hub answers every address
and every Tailscale name (`packages/hub/src/auth/browser.ts#hostAllowed`), a guard against DNS rebinding (T-6), not
against a caller inside the tailnet. The loopback default keeps out only what is outside the tailnet and this computer.
Tests hold it on the bare hub, the keeper, Docker and k3d (T-1), where nobody wrote an address, an empty
`FLEET_HUB_HOST=` included. For the owner's devices and every process on
them, case (a) stands on ADR-013's acceptance until O-2 closes it (TM-2); another user of the hub's computer is T-4 (c).

**(a) What the cookie does by itself:** every act of the owner's on the hub.
- Accepted by: [ADR-013 decision 1 and Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: O-2, H-11

**(b) A forged answer to a decision card.** The cookie answers a card as the owner (`packages/hub/src/api/cards.ts#desk().answer`),
the first answer counts, and nothing checks who tapped. Lysica's charter takes a card's yes for the one act that card asked,
also one that destroys or publishes, and the log says the owner decided. That power is not new with V-8 (2026-12-22). A
prompt sent with the free cookie is recorded as the owner's (T-3, which ADR-013 accepts), and her charter takes the
owner's yes in the conversation for destroying, publishing and spending too
(`packages/hub/src/lysica/persona.ts#outward-facing`). And at `17c7017a`, before V-8, the cookie could already make a card for her
session and answer it. What V-8 adds: she writes the question herself, so a session steered by outside words needs only the
tap, and a real question of hers can be answered by someone else before the owner sees it. «Not spending» limits what a
card's yes covers, not what a holder of the cookie can get: a prompt gets that. ADR-013 is
older than what V-8 adds and does not weigh it; the owner accepts that apart, until a credential got without the owner's
enrolled device can answer no card (O-2's AC-5, a part of TM-2). The hub refuses a card marked `money: true`
(`packages/hub/src/cards/rules.ts#card.data.money`); one that moves money without the mark is stopped by her charter alone. TM-1
asks the owner's device before a money card counts, or a rule on money, people, the irreversible or an outside login (H-11).
Once A-2 turns held writes into cards, the same tap would also free the very act that was held.
- Accepted by: [ADR-028 §1](../decisions/ADR-028-a-forged-answer-to-lysicas-card-is-accepted-for-now.md) (the owner)
- Gap: O-2, H-11
- Planned: A-2

**(c) A forged grant of a standing rule.** The cookie grants a rule Lysica drafted as the owner, and nothing checks who tapped. ADR-013 is older than rules,
and ADR-028 covers a forged answer and says it covers no other case; the owner accepts this one apart. What is new with H-10 is
that a yes given once goes on after whoever gave it is gone, for up to ninety days, and that Lysica writes the draft, so a session
steered by outside words needs the tap on her card and the tap on the rule. What it is worth is small: a rule can
end idle workers of one domain, and all rules together at most ten in a day (`packages/protocol/src/rules.ts#RULES_PER_DAY`), and the cookie can end any session at any time by itself (a), or switch
on «drives every worker», which goes on too. Each rule stands on Lysica's page with the button that takes it back, and its
grant is in the log with the credential that gave it. The owner's yes is for the one kind of rule there is, within its limits: another kind, or a wider
limit, is a case of its own. It named no day on which it ends; O-2's AC-5, by which the free cookie changes no rule, closes the gap (a part of TM-2).
- Accepted by: [ADR-030 §8](../decisions/ADR-030-a-standing-rule-covers-only-acts-from-a-closed-list.md) (the owner)
- Gap: O-2

### T-6 A website the owner visits acts through the hub (DNS rebinding, cross-site requests, another port, framing, script)
- Mitigation: `packages/hub/src/auth/browser.ts#browserRefusal` refuses another name, another origin and a form; the cookie is `SameSite=Strict` (`packages/hub/src/auth/auth.ts#SameSite=Strict`); the page is never framed and runs no injected script (`packages/hub/src/api/http.ts#x-frame-options`); plugin cards draw outside text as text (ADR-017 §6; `tools/gates/plugin.mjs#[address]`).
- Test: `packages/hub/src/api/login.test.ts` — DNS rebinding: a page calling the hub by its own name gets no cookie, no answer and no socket
- Test: `packages/hub/src/auth/browser.test.ts` — the hub answers to addresses, localhost, Tailscale names and the names it was given; never to another name
- Test: `packages/hub/src/auth/browser.test.ts` — a browser request needs the hub's own Origin when it sends one, and JSON for a POST
- Test: `packages/hub/src/api/http.test.ts` — the page is never shown in a frame (no password: another port of this computer is the same site, ADR-013)
- Test: `packages/hub/src/api/events.test.ts` — a page of another site cannot use it, whatever it signs
- Test: `packages/e2e/tests/platform.spec.ts` — API and browser WebSocket require auth; cross-origin WebSocket is refused

### T-7 A forged or replayed webhook
The owner connects no outside webhook until A-2 is enforced (ADR-020, its Status). No code holds that condition.
- Mitigation: an HMAC over id, time and body, compared in constant time, within five minutes (`packages/hub/src/webhook/signature.ts#TOLERANCE_MS`); one record per source and key (ADR-020 §5); the same 401 and the same work for every refusal (ADR-020 §7).
- Test: `packages/hub/src/webhook/webhook.test.ts` — a request is accepted only with its exact body, its id and its time, signed by this secret within five minutes
- Test: `packages/hub/src/webhook/webhook.test.ts` — a refusal opens the same secrets and computes one signature, whoever it was for: what takes time is the same
- Test: `packages/hub/src/events/desk.test.ts` — E-1 AC-3: the same event twice from a source is kept once, decided or not; the same key from another source is another event
- Test: `packages/hub/src/api/events.test.ts` — everything it does not accept gets one and the same answer, whether or not there is such a sender
- Test: `packages/hub/src/api/events.test.ts` — a signature opens its own route and no other, and a Fleet credential does not open that one
- Accepted by: [ADR-020 §7 and Consequences](../decisions/ADR-020-one-door-for-what-happens-outside.md) (the owner)
- Planned: A-2

### T-8 An agent signs as an outside sender
A webhook's secret is a vault entry; one open to agents could let Lysica forge a sender.
- Mitigation: a `webhook.<origin>` secret open to agents is no sender (ADR-020 §7).
- Test: `packages/hub/src/webhook/webhook.test.ts` — a vault entry webhook.<origin> is a sender; one open to agents, changed outside or with no such secret is not, and says why

### T-9 A flood of events or large bodies
- Mitigation: what a worker's Claude writes is bounded at its computer and once more at the hub's door: 16,000 characters of a message, 8 messages of a session, all in memory (`packages/protocol/src/words.ts#WORDS_AT_ONCE`), and 100 messages of 4,000 characters filed in a turn, each at most twice, the second time where its place is put right (`packages/node/src/session/words.ts#KEPT_OF_TURN`). The hub cannot hold a steered node to the last of these, as to any event (T-32 (b)).
- Test: `packages/node/src/session/words.test.ts` — each has its bound: what is shown of a message, what is kept of one, how many of a turn are kept, whose last says so; the next turn begins anew
- Test: `packages/node/src/session/words.test.ts` — of a turn no more messages are kept than its bound where each is put in its right place later: each of them is an event once more then, and no more than that
- Mitigation: an image for a session (ADR-044) is read as a body of up to 15 MiB with the owner's credential alone (`packages/hub/src/api/server.ts#MAX_PICTURE_BODY`), has 10 MiB at the most, and 10 go with a message (`packages/protocol/src/pictures.ts#PICTURES_MAX`). One at a time goes to a computer, 8 wait for it in the hub's memory at the most, and one whose page has left is dropped (`packages/hub/src/api/pictures.ts#WAITING_MAX`); its computer keeps 200 MiB of whole ones for a session (`packages/protocol/src/pictures.ts#PICTURES_KEPT_MAX`). Bodies that are still being read are not counted, as Lysica's pictures and recordings are not.
- Test: `packages/hub/src/api/pictures.test.ts` — nobody but the owner sends one or a message with one: not the supervisor, not a session's token, not nobody; its computer is asked for nothing
- Test: `packages/hub/src/api/pictures.test.ts` — what one is, its bytes say: not a name, not a type somebody claims; what is none, or too large, never reaches its computer
- Test: `packages/hub/src/api/pictures.test.ts` — what is no message with pictures is refused whole: no mark, words in the place of its caption, names that are no ids, too many; nor does any but a worker take one
- Test: `packages/hub/src/api/pictures.test.ts` — a few wait for one computer: past that one is refused with what to do; one whose page has left goes nowhere, and makes room at once; another computer has a line of its own
- Test: `packages/hub/src/api/pictures.test.ts` — while they wait the hub holds each as its bytes alone, not as the request it came in too
- Test: `packages/node/src/session/pictures.test.ts` — what is no picture, is not what its id says, is too large, or is for one that is no worker is refused, and nothing of it stays
- Test: `packages/node/src/session/pictures.test.ts` — what went with no message goes after a day, the oldest once a session's are too many, and as the node starts all of a session it does not know
- Mitigation: 100 waiting per source and 500 in all, with one mark (ADR-020 §6); a 1 MiB body cap, and a larger one read only with a credential (`packages/hub/src/api/server.ts#MAX_MEDIA_BODY`); a cap on WebSocket messages (`packages/hub/src/api/server.ts#maxPayload`). Arriving events also choose when Lysica is told of them, a turn on the owner's account each time: one note for all that waits, once, none while she works or the owner writes to her, never two within 30 s (`packages/hub/src/notes/notes.ts#GATHER_MS`), 6 in an hour and 30 in a day at most, half of what Fleet tells her of events and idle workers together (`packages/hub/src/notes/notes.ts#NOTE_LIMITS`, ADR-038). Today's sources, the owner's schedules, the weather and the workstreams that come back (V-13), bring a few a day, and no outside webhook is connected before A-2 (ADR-020). ADR-020's Consequences, below, do not speak of this cost; ADR-032 does, and ADR-038 set the limit it asked for.
- Test: `packages/hub/src/events/telling.test.ts` — E-12 AC-2: told once: silent until a newer event waits, through a decision, her other turns and a restart of the hub
- Test: `packages/hub/src/events/telling.test.ts` — E-12 AC-2: what a steady sender costs while she settles what each note told her of: never two notes within 30 s nor one within 15 s of her turn, and six in an hour at most (ADR-038)
- Test: `packages/hub/src/api/events.test.ts` — a body past 64 KiB is 413 for any name, signed or not; one that is no object is 400 only once its signature is right
- Test: `packages/hub/src/api/events.test.ts` — a body that never ends is cut once it is past 1 MiB, whoever sends it
- Test: `packages/hub/src/events/desk.test.ts` — all sources together never have more than 500 waiting, marks aside
- Test: `packages/e2e/tests/hygiene.spec.ts` — the hub survives a browser message over the size limit
- Accepted by: [ADR-020 Consequences](../decisions/ADR-020-one-door-for-what-happens-outside.md) (the owner)

### T-10 Outside words reach Lysica unmarked, or get into the log or the memory
- Mitigation: secrets redacted and invisible characters removed before an event is kept (`packages/hub/src/events/rules.ts#redact(visible(s))`); words fenced in her tool (`packages/mcp/src/events.ts#fleet_events`); Fleet's note that events wait is made of sources and counts alone, without the kind, which is a sender's word (`packages/hub/src/events/words.ts#waitingNote`).
- Test: `packages/hub/src/events/telling.test.ts` — E-12 AC-1: no word of an event is in the note, whatever field its sender put it in, its kind too
- Test: `packages/hub/src/events/desk.test.ts` — nothing shaped like a secret and nothing invisible is stored, in any field
- Test: `packages/hub/src/rules/supervisor-gate.test.ts` — outside events: reading them counts as outside text, deciding one steers nothing (ADR-020)
- Test: `packages/e2e/tests/events.spec.ts` — E-1 AC-5: a signed webhook reaches Lysica as fenced text, is decided once and is in the audit log
- Accepted by: [ADR-020 Consequences](../decisions/ADR-020-one-door-for-what-happens-outside.md) (the owner)
- Planned: A-2

### T-11 A plugin overreaches: hosts, files, processes, environment, a crash
A library that holds a socket runs in a child; `node-ical` runs inside the hub's own process
(`packages/plugin-calendar/src/hub/ical.ts#node-ical`). The child «reaches every door open on this computer, the hub's own
included, which takes whoever is inside for the owner», and «what guards against that is the version, pinned exactly and
read before it changes» (ADR-017 §5). The lockfile pins every version exactly, and a change to it is the owner's to approve: the
autonomous lane never ships one (`tools/ops/autonomy.mjs#package-lock`). The packages' own ranges
(`packages/plugin-calendar/package.json#node-ical`, `packages/plugin-whatsapp/package.json#uqr`) matter only when the
lockfile is made again.
- Mitigation: https to the manifest's hosts only, no redirect, a deadline and a size (`packages/hub/src/plugins/reach.ts#reach`); the child runs with `--permission`, reads only the release, and gets no environment (`packages/hub/src/plugins/child.ts#childFlags`, `packages/hub/src/plugins/child.ts#bareEnv`); a plugin's error stays its own (`packages/hub/src/plugins/guard.ts#AsyncLocalStorage`); G-PLUGIN `[isolation]` (`tools/gates/plugin.mjs#[isolation]`).
- Test: `packages/hub/src/plugins/reach.test.ts` — only https, only the manifest's hosts, no other port, no redirect followed, no endless answer
- Test: `packages/hub/src/plugins/reach.test.ts` — a child's environment holds nothing of Fleet's or of a login
- Test: `packages/hub/src/plugins/reach.test.ts` — a real child reads the release, and cannot read another file, write, start a process or see the environment
- Test: `packages/hub/src/plugins/stray.test.ts` — a plugin that throws at nobody costs its own call, and neither the hub nor anyone else's connection
- Accepted by: [ADR-017 §5](../decisions/ADR-017-mission-control-and-plugins.md) (the owner)

### T-12 A plugin's connection can write as the owner, or its token is read
Each plugin asks for read access only, and the scope is the guard (ADR-017 §9). Fleet sets the scope only of the login
it runs itself, Google's, which asks for two read-only scopes
(`packages/plugin-calendar/src/hub/google-login.ts#calendar.events.readonly`). A GitHub or Slack token the owner pastes
is kept and used as it is: Fleet links the owner to make one that only reads, but reads no scope back
(`packages/plugin-github/src/hub/api.ts#!x-oauth-scopes`, `packages/plugin-slack/src/hub/api.ts#!x-oauth-scopes`), so a
pasted token that can write (a Slack user token made for another app, with `chat:write`) writes as the owner when
anything uses it. WhatsApp's keys could write as the owner. And `POST /api/vault/:name/reveal` refuses no plugin
name (`packages/hub/src/api/vault.ts#vault.reveal`), unlike `PUT` (`packages/hub/src/api/vault.ts#isPluginSecret`), so
the free cookie reveals the plugins' tokens too, and `plugin-key.<connection>`, the vault entry that opens WhatsApp's
sealed state (`packages/hub/src/plugins/store.ts#pluginKeyName`). Whoever also reads `fleet.db`, which has no file mode
(T-4 (e)), gets keys that write as the owner; that comes from reading the code, not from a run.
- Mitigation: plugin secrets are granted to no session (`packages/hub/src/plugins/store.ts#saveSecret`); every plugin asks its provider for reading only (ADR-017 §9).
- Test: `packages/plugin-calendar/src/hub/google.test.ts` — the login asks Google for reading only, and for one that lasts
- Test: `packages/plugin-slack/src/hub/hub.test.ts` — the app it asks the owner to create can read and nothing else, and the link carries it whole
- Test: `packages/plugin-github/src/hub/hub.test.ts` — it asks one constant question that cannot change anything, with the token in the header alone
- Test: `packages/plugin-whatsapp/src/adapter/link.test.ts` — nothing in the adapter calls what writes, marks as read, shows the owner on line or changes a chat
- Test: `packages/hub/src/rules/vault.test.ts` — what is kept for a plugin is granted to no session, not even by the owner (403)
- Test: `packages/hub/src/plugins/host.test.ts` — an account is connected, read, drawn and told to the page, and its secret is nowhere but the vault
- Accepted by: [ADR-017 §9 and Consequences](../decisions/ADR-017-mission-control-and-plugins.md) (the owner)
- Accepted by: [ADR-013 decision 4](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: O-2

### T-13 A plugin's words steer Lysica
- Mitigation: facts and words are kept apart, words reach her only at the level the owner set, fenced (`packages/hub/src/plugins/rules.ts#answerText`); summaries come from a reader with no tools (`packages/claude/src/launch.ts#--disable-slash-commands`; ADR-017 §10).
- Test: `packages/hub/src/plugins/host.test.ts` — Lysica gets the facts of every connection and the words of those open to her
- Test: `packages/hub/src/plugins/rules.test.ts` — the reader gets numbered notes, and is believed only about notes it was given
- Test: `packages/claude/src/launch.test.ts` — a sealed launch can only answer: its whole line, with no tool, no MCP server and no slash command
- Accepted by: [ADR-017 §8](../decisions/ADR-017-mission-control-and-plugins.md) (the owner)

### T-14 The vault read at rest or in use
In a container the vault's key lies beside the database, so a copied data volume opens the vault: ADR-012 accepts that
for today's secrets, not yet for outside logins (TM-11). A login value the vault gives a session is read in use too: W-7
is to keep it out of every event, log and screen (TM-9) and to keep the session from sending it away (T-33).
- Mitigation: AES-256-GCM with the name and flag sealed; no second key once `vault.db` exists; tampering fails closed (ADR-010 §1); values never in the audit or a log (ADR-010 §4); `packages/vault/src/crypto.ts#sk-ant-` refuses a pasted Claude credential, a guard against an accident rather than P-3's enforcement.
- Test: `packages/vault/src/vault.test.ts` — refused: a bad name, an empty value, a Claude credential (P-3)
- Test: `packages/vault/src/vault.test.ts` — tampering fails closed: a changed ciphertext, nonce or name, or the wrong key, never gives a value
- Test: `packages/vault/src/keys.test.ts` — openKey: once vault.db exists, a missing key is an error with the reason, never a new key in the keychain or file
- Test: `packages/hub/src/api/vault.test.ts` — the owner adds, lists, reveals and deletes; a list never has a value; the supervisor gets 403 on owner routes
- Test: `packages/hub/src/api/vault.test.ts` — the supervisor lists and reads only secrets open to agents
- Test: `packages/hub/src/api/vault.test.ts` — a grant at spawn: the node gets a token for the names; the token reads only those, on that route only, until the session goes
- Accepted by: [ADR-010 Consequences](../decisions/ADR-010-a-local-vault-and-session-browsers.md) (the owner)
- Accepted by: [ADR-012 decision 4 and Consequences](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (the owner)
- Accepted by: [ADR-013 decision 4 and Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: W-7

### T-15 A browser profile is used by an agent without the owner
- Mitigation: a record per node and profile, closed to agents by default; the supervisor is refused until the owner opens it; the chooser is tied to the spawn (ADR-010 §7).
- Test: `packages/hub/src/rules/vault.test.ts` — a browser for the supervisor: isolated always; a named profile only one on record that the owner opened to agents
- Test: `packages/hub/src/api/vault.test.ts` — the supervisor uses a named browser profile only once the owner opens it to agents; an isolated one always
- Test: `packages/e2e/tests/vault.spec.ts` — the supervisor starts a session with a browser profile only once the owner opens it to agents, with one click
- Mitigation: a browser that is watched, held, read or joined (W-2, ADR-040) is held to the same record: only the owner holds one and moves in it, over the page socket the supervisor's token does not open and only while they hold it (`packages/hub/src/views/relay.ts#browserHeld`); the supervisor reads one, or starts a session into one, only where its profile is open to agents, and an isolated one only while the owner has not held it since it opened, for they may have logged in there by hand (`packages/hub/src/rules/views.ts#lookRefusal`, `packages/hub/src/rules/views.ts#joinRefusal`, `packages/hub/src/rules/views.ts#browserTouched`, as its node says it: `packages/node/src/browser/browsers.ts#touched.add(`, kept until that session ends or starts again); while the owner holds one their keys go to the tab they took, whatever another tab does, to none but the tab that opened it when theirs closes, and none stays down after (`packages/node/src/browser/held.ts#frontOf(live`, `packages/node/src/browser/input.ts#letGo`); a hold ends when the owner hands back, when their view or page closes, three minutes after their last move or with the browser (`packages/node/src/browser/browsers.ts#release(live`).
- Test: `packages/hub/src/rules/views.test.ts` — ADR-040 §6, §7: an isolated browser the owner has had their hands in may hold a login of theirs: the supervisor neither reads it nor starts a helper into it, through a joiner either; the owner does both, and a named profile is judged by its record as before
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §6, §7: once the owner has had their hands in an isolated browser the supervisor neither reads it nor starts a helper into it; the owner does both
- Test: `packages/node/src/browser/held.test.ts` — ADR-040 §6: a browser the owner has held says so until its session ends or starts again, through a session that joined it too, a link to it that broke and a browser that opened anew
- Test: `packages/node/src/browser/held.test.ts` — W-2 AC-3: while the owner holds a browser their keys go to the tab they took: a tab behind that loads again does not come in front, is not pictured and gets none of them
- Test: `packages/node/src/browser/held.test.ts` — W-2 AC-3: under a hold the tab in front changes only to one the owner's own tab opened, or, when theirs closes, back to the tab that opened it, and their page is told; a move of theirs on its way to the tab before is dropped
- Test: `packages/node/src/browser/held.test.ts` — W-2 AC-3: when the tab the owner holds closes and none opened it, no tab is theirs: the newest is shown, and gets no key, text or wheel of theirs until they press the pointer in it
- Test: `packages/node/src/browser/held.test.ts` — W-2 AC-3: a key the owner had down when their hold ended comes up: handed back, run out, or their tab changed
- Mitigation: on the node a running session browser answers on a pipe or socket file that any process of the node's user can open, as it can read `state.json`: no boundary is claimed there. Elsewhere than on Windows the socket file lies in a folder of the node's own, 0700, never under a name anyone can guess in a shared temp folder (`packages/node/src/browser/registry.ts#socketsDir`, `packages/node/src/browser/registry.ts#privateDir`). The folder that names it is the session's own, 0700 and emptied at each start (`packages/node/src/browser/registry.ts#freshRegistry`); the node reads there only plain files, never a pipe that would hold it (`packages/node/src/browser/registry.ts#readPlain`), takes from one only a named pipe or a socket in its own folder for them, never an address on a network, and loads no code the file names (`packages/node/src/browser/registry.ts#localEndpoint`); a session that joins another's browser looks it up in a folder of its own, where the node alone writes one file made from what it judged, with the node's own Playwright as the code to load, so that no code a host session's file names is loaded by a joiner and no address on a network dialled, and only into a real folder, never through a link in its place (`packages/node/src/browser/join.ts#shareBrowser`; which of this computer's browsers that file names is the host session's to say, and it can name another session's, which it could reach itself; against the node's user itself, which can write any session's folder, no boundary is claimed, as above); a hand in the page comes only over the hub link and is obeyed only while the owner holds that browser (`packages/node/src/browser/browsers.ts#input(sessionId`); a session joins only a browser of a session that runs on the same node (`packages/node/src/browser/browsers.ts#joinRefusal`), and nothing but a session's own start is ever given one: no saved web lookup opens or shares a session's browser or profile.
- Test: `packages/node/src/browser/join.test.ts` — ADR-040 §6: what a host session plants in its own folder never reaches a joiner: no address on a network, no code of another's to load, no field the node did not write
- Test: `packages/node/src/browser/join.test.ts` — ADR-040 §6: a joiner's folder that is a link to another folder is refused: nothing where it points is cleared or written
- Test: `packages/node/src/browser/join.test.ts` — ADR-040 §6: a joiner's folder holds one file, the node's own, while its host's browser runs, and none after: written when that browser appears, again when it started anew, gone with it
- Test: `packages/node/src/browser/registry.test.ts` — only a pipe or a socket of this computer is a browser's address: never one on a network
- Test: `packages/node/src/browser/registry.test.ts` — the sessions' browsers put their socket files in a folder of the node's own, private to its user: under the data dir, or, where that is too long for a socket's path, under a short name of its own in the temp folder
- Test: `packages/node/src/browser/registry.test.ts` — a registry folder is read without waiting on it: only a plain file counts, never a pipe, a link or a folder, and none past 64 kB
- Test: `packages/node/src/browser/real.test.ts` — W-2 AC-3, ADR-040 §6: a real session browser is found by its name, shown, held and moved by the owner's hand, read as text, and worked in by a second session; closing ends it for both
- Test: `packages/hub/src/rules/views.test.ts` — ADR-040 §6: the supervisor joins only a browser she could have been given, an isolated one or a profile the owner opened to agents, of a session she may act on
- Test: `packages/hub/src/api/views.test.ts` — ADR-040 §7: the supervisor reads a named profile's browser only once the owner opened that profile to agents, also through a session that joined it
- Test: `packages/hub/src/api/views.test.ts` — W-2: only the owner takes a session's browser and hands it back; it is audited with on alone, and the supervisor gets 403
- Test: `packages/hub/src/api/views.test.ts` — W-2: the page socket is the owner's alone: the supervisor's token opens none, so she watches no browser and moves no hand in one
- Test: `packages/hub/src/views/relay.test.ts` — W-2: the owner's hand reaches the browser only while they hold it, and only from a page that watches it
- Accepted by: [ADR-010 §7 and Consequences](../decisions/ADR-010-a-local-vault-and-session-browsers.md) (the owner)

### T-16 One kind of credential taken for another
The API token as the owner (on a card of Lysica's own too), a header promoting it, a vault or webhook credential opening
another route. Nothing rotates or revokes a token: the cookie lives 30 days, and only a new cookie secret in
`secrets.json` revokes it.
- Mitigation: no header changes the actor (`packages/hub/src/auth/auth.ts#cookieValid`); an owner-only route takes the actor credential only (`packages/hub/src/api/router.ts#humanOnly`); each other credential opens its one route (`packages/hub/src/api/server.ts#vaultSession`); a card made with the API token is Lysica's whatever the request says, and that token answers none (`packages/hub/src/api/cards.ts#askAsLysica`, `packages/hub/src/api/server.ts#humanOnly`).
- Test: `packages/hub/src/auth/auth.test.ts` — the token decides the actor: the API token cannot claim to be the owner
- Test: `packages/hub/src/api/routes.test.ts` — the owner-only routes are exactly these
- Test: `packages/hub/src/api/events.test.ts` — a signature opens its own route and no other, and a Fleet credential does not open that one
- Test: `packages/hub/src/cards/hers.test.ts` — V-8 AC-1: a card asked with the supervisor's credential is Lysica's, by her session and not by what the request says; one that moves money is refused
- Test: `packages/hub/src/cards/hers.test.ts` — V-8 AC-2: only the owner answers: neither she nor the hub can, and an unanswered card tells her so without an answer of the owner's
- Planned: O-2

### T-17 A Claude credential is read, stored or forwarded (P-3)
Two helpers get their parent's environment whole, Claude's variables included when the shell that started it set them
(A1): `ps` and `git rev-parse`. Neither sends it anywhere, and a process's environment is open only to its own uid,
which reads the parent's anyway: it breaks the letter of P-3 (strip them from child environments) without exposing the
credential further (N-12).
- Mitigation: login state comes from `claude auth status` (`packages/claude/src/cli.ts#authStatus`); Claude's variables are stripped from sessions (`packages/claude/src/launch.ts#STRIPPED_ENV`), builds and the processes the keeper runs (`packages/keeper/src/rules.ts#childEnv`); a login code is kept nowhere (`packages/hub/src/fleet/prompts.ts#'gate'`); the supervisor never acts on a login or probe session (`packages/hub/src/rules/arbitration.ts#arbitrate`).
- Test: `packages/claude/src/launch.test.ts` — per-account config dirs are passed as CLAUDE_CONFIG_DIR; credentials-bearing env is stripped
- Test: `packages/claude/src/classify.test.ts` — args/env/settings
- Test: `packages/claude/src/launch.test.ts` — authStatus: "logged out" only when claude says so; a missing or garbled claude is an error, not a logout
- Test: `packages/keeper/src/rules.test.ts` — a build sees what git and npm need, and no credential (P-3)
- Test: `packages/keeper/src/releases/procs.test.ts` — a build tool sees no credential of the keeper (P-3)
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2: a login code sent from the page while her session is at a login screen is in no event, no audit, no file and not in the hub's memory; the act is audited (P-3)
- Test: `packages/hub/src/api/routes.test.ts` — a login's code is written nowhere, and a stop that failed is not told as done
- Test: `packages/memory/src/text.test.ts` — redact: provider tokens, keys, JWTs and password assignments go; ordinary text stays
- Accepted by: [ADR-012 Consequences](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (the owner)
- Gap: N-12

### T-19 A prompt's sender is mislabelled: a worker's or a page's words pass as the owner's
**(a) Through a credential.** The sender is decided by credential, so a session that holds the free cookie is the
owner (T-3). ADR-007's known gaps name the prompts no hook may count; whoever builds A-2 closes or accepts them.
- Mitigation: the hub keeps who sent each prompt, by credential (`packages/hub/src/fleet/prompts.ts#sentBy`); `[Fleet]` anywhere makes a prompt untrusted (`packages/hub/src/rules/supervisor-gate.ts#promptIntegrity`); Fleet's notes go only into an empty box (`packages/node/src/session/note.ts#NoteGuard`).
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2: whoever's credential sent her a prompt is its sender: hers is never among what the owner said
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2: what is typed in her terminal has no sender: the hub keeps none of the keys, and only what the page or a route sent is the owner's
- Test: `packages/hub/src/rules/supervisor-gate.test.ts` — A-17 AC-3 with Fleet's notes: the hub sends a note as its own (system), yet a prompt that holds [Fleet] anywhere is untrusted, whoever the hub says sent it
- Test: `packages/node/src/session/note.test.ts` — the supervisor's keys without an Enter, and right behind them a note: two prompts, never one
- Accepted by: [ADR-013 Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: O-2
- Planned: A-2

**(b) Through the page's terminal.** A page that shows a session draws its terminal, and xterm answers by itself what a
program prints to ask it (where the cursor is, what terminal it is), through the same handler as the owner's keys
(`packages/web/src/session/Terminal.tsx#term.onData`). The page does not send such an answer (H-20), so a worker that prints
a question neither counts as the owner typing nor hears anything from an open page. Two things still go into the session as
the owner's input (`packages/hub/src/fleet/relay.ts#this.host.type(s,`) with nobody's hand on the page: the focus report that
xterm sends at once whenever a program turns those on (`?1004h`, as Claude Code does), and the answer to where the cursor is
while it stands in the first row, columns 2 to 16, whose bytes are those of F3 with a modifier. Neither counts as typing on
the hub or on the node, so neither keeps Lysica out. But the node holds a note of Fleet's and a task's brief back for 2 s after
anything went in (`packages/node/src/session/note.ts#this.keysAt`), so a worker that prints one of the two again
and again can put off what Fleet would type into that worker's own session, and into no other. The page is no wall: whoever
holds the owner's cookie sends keys as the owner (a). What is held back and what counts is one list of shapes, held against
the answers of the xterm the page has; a new version turns that test red until somebody has read what it answers.
- Mitigation: the page sends no answer of its terminal's but that of a cursor in the first row, whose bytes are those of F3 with a modifier (`packages/web/src/session/Terminal.tsx#isTerminalAnswer(data)`, `packages/protocol/src/keys.ts#isTerminalAnswer`).
- Mitigation: what xterm sends by itself is taken out before anything counts as typed (`packages/protocol/src/keys.ts#REPORTS`), on the hub (`packages/hub/src/fleet/hub.ts#typedKeys(data)`) and on the node (`packages/node/src/session/typing.ts#typedKeys(data)`).
- Test: `packages/protocol/src/keys.test.ts` — what xterm sends by itself is no key: focus, the mouse, its answers to the program; what somebody typed stays, around them too
- Test: `packages/hub/src/api/prompt-senders.test.ts` — what xterm sends by itself over a terminal (focus gone, the mouse moved) is no typing: Lysica's prompt is not refused for it; a key of the owner's is
- Test: `packages/web/src/session/terminal.test.ts` — H-20 AC-1: no answer that the page's xterm gives to a question leaves the page; a key, a paste, the mouse and focus do
- Test: `packages/e2e/tests/terminal-asked.spec.ts` — H-20 AC-1, AC-2: a worker prints questions to its terminal while the page shows it: the page answers none, and Lysica can still prompt it; a key of the owner's keeps her out

### T-20 A card's yes reaches the wrong dialog: the owner allows one call, another runs
**(a) A dialog Fleet works out.** The node refuses a mismatched answer only when the caller says what was asked. Lysica's
yes always says it: the hub takes it, by an answer or by keys, only to the question a read last showed her, and sends that
question with it. The owner's `asked` is optional (`packages/protocol/src/messages.ts#PendingPermission.optional()`), and
without it the node answers whatever stands (`packages/node/src/session/typing.ts#answerPermission`). Which one
stands is worked out from hooks that most often come before their dialog. Where the same call is asked again and its dialog
comes first, that dialog takes no yes given to another call that waits, its top on the screen or not. A no can reach it where its top is
off the screen, and a yes read for the first of two equal calls can reach the second (ADR-029, which names what else stays open).
Which website the sandbox asks about no hook says: it is read off the screen alone, and whoever asks chose it. The card names it only where all
that the question's frame holds is one host's name and the option that stops the asking names no other; else it says that the name cannot be read (what this cannot tell: `docs/spec.md`, «What the sandbox asks by itself»).
- Mitigation: which question stands is worked out from hooks and the screen (`packages/node/src/session/questions.ts#sameQuestion`); the hub refuses a yes of Lysica's to a question no read showed her (`packages/hub/src/rules/asked.ts#blindRefusal`, `packages/hub/src/api/shown.ts#ShownQuestions`), and her tool may name the question she read (`at`), and is then refused when the session asks something else (`packages/mcp/src/tools.ts#fleet_answer_permission`).
- Test: `packages/hub/src/api/routes.test.ts` — an answer that says what was asked is for that question alone; one that does not is as it always was
- Test: `packages/node/src/session/questions.test.ts` — an answer is typed only into the question it was given to, and once, unless its key was lost
- Test: `packages/claude/src/connects.test.ts` — a website's name that does not stand whole on the screen is said to be so, never guessed: its line off the screen, cut, or under other words; what its option offers is told where that is whole
- Test: `packages/claude/src/connects.test.ts` — with the names tried here, no word of whoever chose them reaches the card, however much of its dialog is on the screen: a second «Host:», a sign no host has, a line break, words behind it, each in the option too
- Test: `packages/node/src/session/connects.test.ts` — the card names the website and what the yes that stops the asking is for; the next website is another question, and a yes to the first is none to it
- Test: `packages/node/src/session/side-by-side.test.ts` — two agents ask side by side: the card is the question whose dialog stands on the screen, and the other is asked after it
- Test: `packages/hub/src/api/asks.test.ts` — A-3 AC-2: the hub takes Lysica's yes only to the question her fenced read showed her; a no, and the owner's answer, stay free
- Test: `packages/hub/src/api/asks.test.ts` — A-3 AC-2: at a permission, Lysica's keys are taken as her yes is: Enter, 1 or raw text only once her fenced read showed her the question; Esc alone always; the owner's keys stay free
- Test: `packages/node/src/session/same-call.test.ts` — A-23 AC-6: while the same call asks again and its hook has not come, its dialog takes no answer given to the first, however that one ended
- Test: `packages/node/src/session/same-call.test.ts` — A-23 AC-6: while the same call asks again and its hook has not come, its dialog takes no answer given to another call that waits, where it could be that one's too, however the first one ended
- Test: `packages/node/src/session/same-call.test.ts` — A-23 AC-6: so it is where the dialog drawn again is taller than the screen, its top not drawn: a yes to another call that waits is not typed into it before its hook, nor after; where no hook comes a yes waits those seconds; a no waits for none, as it allows nothing
- Test: `packages/node/src/session/topless.test.ts` — A-23 AC-6: a command that is taller than the screen, answered and asked again, its dialog drawn before its hook: a yes read for the call that waits beside it is not typed into it
- Test: `packages/node/src/session/hers.test.ts` — A-23 AC-3: at a permission the node types only up or down and one answer of hers, and only for the question a read showed her

**(b) The seven open findings of review round 11.** Five HIGH and two MEDIUM, in the body of commit `daa184f4`, each a
way the yes reaches another call. They reached `main` unfixed under a Law 2 exception the owner granted in their own
turn («Push now, track the rest»), and no commit since names them fixed. The owner accepts them until N-11 ships.
- Accepted by: [ADR-026 §6](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: N-11

### T-21 The supervisor, or a session as the owner, releases code onto every computer
The supervisor gets only the release branch's tip, but nothing in Fleet knows who wrote that tip. The branch is
`origin/main` by default (`packages/hub/src/config.ts#FLEET_RELEASE_BRANCH`, `packages/keeper/src/main.ts#FLEET_RELEASE_BRANCH`).
ADR-006 §5 counts on what reaches `main` having passed the owner's gates, through the owner's push grant or the
autonomous lane, in which an agent pushes to `main` unasked. A session that holds the owner's git credentials (A13, T-29)
can push there too, and Lysica, with her switch on, may then release that push onto every node, with no cookie at all. Only
GitHub's protection of the branch stands in the way, a setting outside Fleet and outside this repository
([Not covered](#not-covered)).
- Mitigation: the supervisor needs the owner's switch and gets only the release branch's tip, read from the remote (`packages/hub/src/api/release.ts#SUPERVISOR_RELEASES`; ADR-006 §5); a build sees no credential (`packages/keeper/src/rules.ts#buildEnv`). The owner's credential bypasses both (T-1).
- Test: `packages/hub/src/fleet/fleet.test.ts` — the supervisor releases only once the owner switched it on; the owner always
- Test: `packages/keeper/src/releases/releases.test.ts` — a remote branch is read from the remote: not the local ref, not a branch whose name ends like it
- Test: `packages/keeper/src/releases/releases.test.ts` — a release is what its commit says: a replace ref in the repository cannot swap the files
- Test: `packages/keeper/src/rules.test.ts` — refs: branches, tags, shas and HEAD~n reach git; options and ranges never do
- Accepted by: [ADR-006 §5 and «the owner's push grant or ADR-003's lane»](../decisions/ADR-006-canary-releases-through-fleet-keeper.md) (the owner)
- Accepted by: [ADR-013 Consequences](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: N-10, O-2

### T-22 «Lysica drives every worker» widens what a steered supervisor reaches
ADR-005 §3 makes drive on every worker the owner's switch; what a steered supervisor does with it, its Consequences
leave to this document (T-3). Whether to trust a folder stays the owner's: her keys, prompts and handoffs say no yes to it, and
at a setup screen one answer of hers goes at a time (ADR-029). What ADR-029 leaves open is named there: a question drawn too late
to be seen, words of hers that became a shell command in a way Fleet does not know and showed too late, and a computer with an older
Fleet until it is updated.
- Mitigation: the switch is owner-only and audited, and never reaches a supervisor, login or probe session; the owner typing wins (`packages/hub/src/rules/arbitration.ts#DRIVE_ALL`).
- Mitigation: what is hers is typed only where the screen takes it (`packages/protocol/src/hers.ts#supervisorKeysRefusal`, `packages/node/src/session/hers.ts#refusesKeys`), never behind words of somebody else's in the box (`packages/node/src/session/hers.ts#BOX_HAS_WORDS`), and a yes to trust belongs to one start and is given once (`packages/node/src/session/trust.ts#TrustGate`).
- Mitigation: whether to trust another folder, which a `/cd` of hers can open, is told to the owner and answered by them in the terminal alone (`packages/node/src/session/stands.ts#otherFolder`, `packages/hub/src/lysica/keep.ts#otherFolder`).
- Test: `packages/node/src/session/hers.test.ts` — A-23 AC-1: at a start's question whether to trust the folder the node types none of the supervisor's keys but Esc, and no prompt of hers, also where it is drawn while the session works
- Test: `packages/node/src/session/hers.test.ts` — A-23 AC-1: no answer to a card is a yes to a folder, whoever gives it: while that question stands, none is typed, and the permission that waits beside it is answered once its own dialog stands there
- Test: `packages/node/src/session/hers.test.ts` — A-23 AC-1: no key of hers is a ! at the prompt box, whatever stands before it, and nothing of hers goes in while that is in shell mode
- Test: `packages/protocol/src/hers.test.ts` — A-23 AC-1: no character that shows nothing hides the ! at the start of her words: a terminal can drop it on the way, and the ! is then first
- Test: `packages/protocol/src/hers.test.ts` — A-23 AC-1: nor does what Claude Code takes out of a paste before it looks for the !: a control string (one of U+0090, U+0098 and U+009D to U+009F up to its end), and lines that are an image's path
- Test: `packages/node/src/session/shell-mode.test.ts` — A-23 AC-1: words of hers that the box shows in shell mode get no Enter, however late in the 2 s they have to show; the owner's prompt is not typed behind them, and their Enter goes once the prompt box is back with them
- Test: `packages/node/src/session/shell-mode.test.ts` — A-23 AC-1: nor is anybody's prompt typed into a box in shell mode where they show later than that, as behind an image that is slow to read: it would run with them
- Test: `packages/node/src/session/owner-words.test.ts` — F12: half a sentence of the owner's in the prompt box is never sent together with the supervisor's: neither her prompt nor her keys go in, nor do they clear it; once the owner sent it, hers goes in alone
- Test: `packages/node/src/session/stands.test.ts` — F13: a session that waits at a question no hook tells of says so once that stood a few seconds, by itself: whether to trust another folder as the trust gate, any other menu as one that asks in its terminal; it is over as the prompt box is back
- Test: `packages/node/src/session/trust.test.ts` — F32: a yes is one: while the first is on its way, and for the seconds its Enter has to show, another press is refused and says why; one whose Enter was lost can be given again
- Test: `packages/node/src/session/hers.test.ts` — A-23 AC-2: a login and the text style take one answer of the supervisor's at a time, of two sent together too, and no prompt
- Test: `packages/node/src/session/trust.test.ts` — A-23 AC-4: a handoff's yes ends with its start: at the prompt box, as a prompt is taken, with its Enter, and at the next start
- Test: `packages/hub/src/api/lysica.test.ts` — the drive switch is the owner's, persists and is audited
- Test: `packages/hub/src/rules/rules.test.ts` — arbitration: the owner always; the supervisor only with drive, never on login or probe, never while the owner types
- Accepted by: [ADR-005 §3](../decisions/ADR-005-lysica-the-commander.md) (the owner)

### T-23 Studio or embeddings send the owner's text to Google
ADR-007's known gaps say the gate does not judge her Gemini routes yet; whoever builds A-2 closes or accepts that.
- Mitigation: the key lives on the hub alone (`packages/hub/src/parts.ts#GEMINI_API_KEY`); a picture is sent only from inside the session's folder, with real image bytes (`packages/mcp/src/studio.ts#registerStudioTools`); embeddings are opt-in (ADR-007 §3); a studio budget, unset by default.
- Test: `packages/mcp/src/studio.test.ts` — a picture outside the working directory, or one whose bytes are not a picture, never leaves the machine
- Test: `packages/hub/src/api/budget.test.ts` — studio calls a day: paint, edit, look and ask count once sent, a failure Gemini billed too; the owner's do not; her status shows the budget
- Accepted by: [ADR-005 §4](../decisions/ADR-005-lysica-the-commander.md) (the owner)
- Accepted by: [ADR-007 §3](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)
- Planned: A-2

### T-24 The memory turns outside text into trusted facts, or Lysica rewrites what the owner decided
- Mitigation: a writer's taint lowers what is stored, and the author comes from the credential (ADR-007 §2, §4); what the owner decided Lysica cannot change (ADR-020 §4). A note of hers that says it comes from the owner or a session quotes words Fleet recorded from them, one that quotes a session, a task, a web page or what a workstream keeps as outside text is `untrusted`, the hub files it in its session's domain, and only the owner makes one general: when she replaces it, the mark stays on the very words they marked or goes, and a search of another domain never tells what such a note quotes (ADR-007 §5). Of a note kept from outside text, the answer to one she keeps gives the id alone while her conversation holds none.
- Test: `packages/hub/src/api/gate.test.ts` — a fact Lysica keeps after reading untrusted text is stored untrusted, her write is gated, and reading it taints for good
- Test: `packages/memory/src/memory.test.ts` — facts: a writer's taint lowers what is stored, a writer replaces their own fact, caps are per author, forget erases the subject
- Test: `packages/memory/src/knowledge.test.ts` — A-18 AC-7: a note from the owner or a session quotes words Fleet recorded from them, or is refused with the reason
- Test: `packages/memory/src/knowledge.test.ts` — A-18: a note is trusted no more than the conversation that kept it, nor than whoever said the words it quotes
- Test: `packages/hub/src/api/knowledge.test.ts` — A-18 AC-1 and AC-5: a note is filed in the domain of the session or the task it names, whatever domain the request names
- Test: `packages/hub/src/api/knowledge.test.ts` — A-18 AC-8: only the owner marks a note as general, and every domain finds it then
- Test: `packages/hub/src/api/knowledge.test.ts` — A-18 AC-12: of a note kept from outside text only the id is told while her conversation holds none; a conversation that does is shown it, and it counts
- Test: `packages/hub/src/api/knowledge.test.ts` — A-18 AC-12: a worker's words stay outside text when a later prompt to that worker repeats them; the one she is told by its id she can ask for by it
- Test: `packages/hub/src/api/knowledge.test.ts` — A-18: Lysica's note that quotes a workstream is outside text when those words are kept there as outside text, or as hers from a conversation that held some
- Test: `packages/memory/src/knowledge.test.ts` — A-18 AC-4: in a search of one domain, a note found there only by its mark is told without the words it rests on: the owner marked the note, not those
- Test: `packages/memory/src/versions.test.ts` — A-18 AC-4: a note marked general stays so when it is replaced with exactly its own words and trusted no less, and brings no others; in any other way only the owner keeps the mark
- Test: `packages/hub/src/events/rules.test.ts` — what the owner decided only the owner changes

### T-25 Domains are not walls yet
A domain is a label until A-15, and A-15's walls need sessions under their own OS identity first (TM-6 needs TM-4).
A-15 then refuses and logs a vault secret, a folder, an account or a tool of another domain (its AC-2 and AC-6), and W-7 a
login of another domain (its AC-3).
- Accepted by: [ADR-021 Consequences](../decisions/ADR-021-a-domain-is-the-owners-configuration.md) (the owner)
- Gap: N-10, A-15, W-7

### T-26 The hub's data at rest, read by whoever has the disk
`fleet.db` and `memory.db` hold prompts, replies and payloads in clear, with no file mode (T-4 (e)). Their backups hold the same,
in a folder that is its user's alone where the disk keeps such rights (A2).

**(a) The memory and the event door's inbox.** Both keep text in clear, and redact what is shaped like a secret first.
- Mitigation: the memory and the event door redact text shaped like a secret before they keep it (`packages/memory/src/text.ts#redact`, `packages/hub/src/events/rules.ts#redact(visible(s))`; ADR-007 §2).
- Test: `packages/memory/src/memory.test.ts` — episodes: fragments stored once, secrets redacted, searchable by words at once, dropped with their session
- Test: `packages/hub/src/events/desk.test.ts` — nothing shaped like a secret and nothing invisible is stored, in any field
- Accepted by: [ADR-007 Consequences](../decisions/ADR-007-harness-kernel-and-fleet-memory.md) (the owner)
- Accepted by: [ADR-020 Consequences, «The payload lies in clear in»](../decisions/ADR-020-one-door-for-what-happens-outside.md) (the owner)

**(b) The event log.** `fleet.db`'s event log keeps hook events as they came, prompts and replies included, up to its
last 100,000 rows (`packages/hub/src/store/db.ts#addEvent`, `packages/hub/src/fleet/prompts.ts#signed`), and redacts
nothing: a key the owner pastes into a prompt lies there whole. ADR-007 takes the memory in clear, which redacts, and
ADR-020 the inbox's payloads; for the event log the owner accepts it until O-16 ships.
- Accepted by: [ADR-026 §7](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-16

### T-27 The node↔hub link in the clear, or a node that dials a hub that is not the owner's
A session reads its secrets from the hub its node reaches, over the node's own link. The node proves itself with the
shared token and checks nothing of the hub but TLS when there is any. In a cluster the node dials `ws://hub:7300`
inside the namespace (`deploy/helm/fleet/templates/node.yaml#ws://hub:7300`); the default is loopback
(`packages/node/src/config.ts#FLEET_HUB_URL`).

**(a) The link in the clear.** ADR-010 accepts the cost: a node on another computer should reach the hub over `wss://`
or a tailnet, or its secrets cross the network in the clear.
- Accepted by: [ADR-010 Consequences, «or secret values cross the network in the clear»](../decisions/ADR-010-a-local-vault-and-session-browsers.md) (the owner)

**(b) A hub that is not the owner's.** The node takes whatever answers at its hub's address for the owner's hub: it
hands that the node token at the upgrade and each session's vault token when the session reads, and runs every RPC it
sends (T-1). That comes from reading the code, not from a run. The owner accepts it until O-2 ships (TM-12).
- Accepted by: [ADR-026 §8](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-2

### T-28 Nothing bounds what a supervisor does
An act that moves money or uses an outside login needs the opposite: no limit set must mean refused (TM-10). A standing rule holds to
that for the one kind of act it may cover (H-10): without its limit it is refused, or, found so in the file, covers nothing. It bounds what
is done as covered by the rule, and not `fleet_kill`, which the drive switch opens without a limit.
- Mitigation: a budget of workers at once, starts an hour and studio calls a day (`packages/hub/src/config.ts#FLEET_SUPERVISOR_MAX_WORKERS`); each is unset by default, which caps nothing; production's chart sets the last two (`deploy/helm/fleet/values-prod.yaml#FLEET_SUPERVISOR_STARTS_PER_HOUR`), and none on her workers at once: there each computer's own cap on sessions bounds them (`packages/node/src/resources/rules.ts#FLEET_MAX_SESSIONS`).
- Mitigation: a task ends at its deadline at the latest, at most 24 hours after it was filed (`packages/hub/src/rules/tasks.ts#deadlineMinutes`), and its worker is then stopped (`packages/hub/src/tasks/workers.ts#stopOwed`), on a Windows computer too (`packages/terminal/src/winstop.ts#windowsEnd`), unless it is left for the owner (`docs/spec.md`, «Tasks», says which); a node there from before N-14 ends nothing.
- Mitigation: an act under a standing rule is counted before it is sent, against a limit every rule must have (`packages/hub/src/standing-rules/desk.ts#count`, `packages/protocol/src/rules.ts#RuleLimit`).
- Test: `packages/hub/src/tasks/stops.test.ts` — A-24 AC-1: solved, failed its last check, past its deadline or canceled: its worker is stopped within 30 s, once, and that is written down
- Test: `packages/hub/src/rules/rules.test.ts` — a supervisor limit from the environment: unset is none, 0 to max is that limit, a typo forbids instead of lifting it
- Test: `packages/hub/src/api/budget.test.ts` — with no limits the supervisor is not held back, and what it spends is still recorded for a limit set later
- Test: `packages/hub/src/api/rules.test.ts` — H-10 AC-5: a rule without its limit is refused with the card, and nobody but Lysica drafts one

### T-29 A session reaches the owner's other credentials and the account's connectors
A session's folder defaults to the home folder (`packages/node/src/config.ts#FLEET_ROOTS`), but a shell reads whatever the
uid can, whatever the folder. Every variable of the node's environment that the strip list does not name reaches every
session, Lysica's included: `packages/claude/src/launch.ts#STRIPPED_ENV` is a list of names to remove, so a `GH_TOKEN` or a
cloud key set for the node is each session's too. With the owner's git credentials a session can push to the release
branch (T-21). Workers and Lysica load the account's connectors and folder servers: only a sealed reader and a check of usage get
`--strict-mcp-config` (`packages/claude/src/launch.ts#--strict-mcp-config`). Workers may run in `auto` mode, and in
`acceptEdits` for files, which the hub allows by default (`packages/hub/src/config.ts#FLEET_ALLOWED_PERMISSION_MODES`);
`dontAsk` runs only what the account's allow rules already let through. What else a session reaches depends on where
its node runs.

**(a) In a container** (Docker, or the cluster's node pod, which runs the same image). A session runs as the node's uid
and reads what that uid holds there: the node's environment, every account's login (whose connectors every session
loads), the keeper's releases and `/data/repo`. ADR-012 accepts that a session has the node's full rights.
- Accepted by: [ADR-012 Consequences, «A session has the node's full rights»](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (the owner)
- Gap: N-10

**(b) On a bare install.** The node runs as the owner's user, so a session reads whatever that user can: SSH keys, `gh`
and cloud logins, git credentials, other apps' tokens, every account's login and its connectors. ADR-006 names this
(«Fleet has no sandbox between the owner's sessions and the owner's files») and leaves it to this document («the risk
is left open here»); ADR-012 covers a container alone. Nothing mitigates it; the owner accepts it until N-10 ships.
What else it does as the owner's user is T-4 (b).
- Accepted by: [ADR-026 §9](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: N-10
- Planned: A-15

### T-30 A plugin's face acts as the owner in the page
A face runs inside the owner's page, with the owner's cookie on every request the page makes. It is bundled into the
page's own code (`packages/web/src/plugins/registry.ts#FACES`), so the page's script policy, which stops an injected
script, lets it run; and the policy sets no `connect-src` (`packages/hub/src/api/http.ts#!connect-src`), so nothing at
run time keeps a face's requests on the hub. What guards it is the gate, read before the code merges, and that every
plugin is the owner's code in this repository.
- Mitigation: G-PLUGIN `[page]`, `[address]` and `[style]` (`tools/gates/plugin.mjs#[page]`, `tools/gates/plugin.mjs#[address]`, `tools/gates/plugin.mjs#[style]`).
- Test: `packages/plugin-calendar/src/web/day.test.ts` — the face writes no address and reaches for nothing: every link goes through the page
- Accepted by: [ADR-017 §4, §6 and §8](../decisions/ADR-017-mission-control-and-plugins.md) (the owner)

### T-31 A dependency's code runs with Fleet's rights
A release's `npm ci` runs every package's install scripts, and the libraries the hub and the node load (node-pty, ws,
`effect`, the plugins' libraries) and the `@playwright/mcp` a session starts run with that process's full rights. On Windows the node also loads copies of node-pty's native part that it
writes beside the original, each by its whole path, once that very file was found the same as the original, byte for byte, or was just written from it: who can change a copy can change the original.
- Mitigation: a build runs with an allowlisted environment, in its own process group (`packages/keeper/src/rules.ts#buildEnv`); the lockfile pins every version exactly, and only the owner ships a change to it (`tools/ops/autonomy.mjs#package-lock`).
- Test: `packages/keeper/src/rules.test.ts` — a build sees what git and npm need, and no credential (P-3)
- Accepted by: [ADR-006 §7](../decisions/ADR-006-canary-releases-through-fleet-keeper.md) (the owner)
- Accepted by: [ADR-017 §5](../decisions/ADR-017-mission-control-and-plugins.md) (the owner)

### T-32 The audit is rewritten, pushed out, or cannot tell who acted
The audit is rows of `fleet.db`'s event log, each naming the actor its credential decided
(`packages/hub/src/fleet/hub.ts#audit.${action}`). Whatever writes `fleet.db` as the hub's user can rewrite it (T-4 (a),
(b)). The Act test needs every act logged, and TM-10 needs each entry to name the credential that did it.

**(a) Who acted.** With the free cookie every act of a session that logged in is audited as `human`, so the log cannot
tell the owner from a steered session (T-3).
- Mitigation: the actor comes from the credential, never from the request (`packages/hub/src/auth/auth.ts#cookieValid`), and the routes audit their acts by that actor (`packages/hub/src/fleet/hub.ts#audit.${action}`). What is granted, done and taken back under a standing rule names the credential too, so there the free cookie is told from the owner token (`packages/hub/src/auth/auth.ts#page-cookie`).
- Test: `packages/hub/src/api/memory.test.ts` — memory routes: the credential decides the author, Lysica cannot overwrite or forget the owner, writes are audited
- Test: `packages/hub/src/api/lysica.test.ts` — the drive switch is the owner's, persists and is audited
- Test: `packages/hub/src/auth/auth.test.ts` — H-10 AC-6: what a request holds is one of three, by the credential alone, and the actor follows from it
- Accepted by: [ADR-013 Consequences, «Anyone who can reach the hub's port is the owner»](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md) (the owner)
- Gap: N-10, O-2

**(b) Pushed out.** The audit is kept with every other event, up to the last 100,000 rows
(`packages/hub/src/store/db.ts#MAX(id)`), so a flood of events, the hook events a worker can forge among them, pushes
the oldest entries out; that comes from reading the code, not from a run. The owner accepts it until O-16 ships.
- Accepted by: [ADR-026 §10](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: O-16

**(c) Written by a computer.** A node's events go into the same log, and memory, the cards and the owner's week act on
what stands there. A node that could name any kind and any actor would write «the owner answered this card», or make a
session's memory forgotten with a forged `audit.forget`; both were done to the hub before this rule, with a stand-in node.
What is left is an event of those kinds that did not happen: about a session of another computer (T-2 (b)), or one the
hub writes itself (`node.connected`, `node.disconnected`, `session.domain`). None of them names the owner as who acted.
- Mitigation: from a node only events of the kinds `hook.*`, `session.*`, `account.*` and `node.*` are taken, with their actor set to `system` by the hub, whatever the node says; any other is refused and logged (`packages/hub/src/fleet/intake.ts#ITS_EVENTS.test(kind)`).
- Test: `packages/hub/src/api/link.test.ts` — a computer writes nothing into the log but what happened on it, and never as the owner: a forged audit, card, release or memory event changes neither the audit nor the memory, and is logged

### T-33 A session steered by what it reads sends a credential it holds out over the network
The main risk of giving an agent a login. A session holds in clear each vault value granted to it, read into its own
shell (`packages/node/src/daemon/launch.ts#vaultPrompt`); it drives the live logins of a browser profile it was given,
whose files its shell can read as the node's user (A5); and it reaches whatever of the owner's its computer holds
(T-29).

**(a) What it is given.** A session holds only what was granted to it.
- Mitigation: its vault token reads only the names granted to its session, on one route (`packages/hub/src/vault/grants.ts#hashToken`); no plugin secret is granted to any session (`packages/hub/src/plugins/store.ts#saveSecret`); a named browser profile reaches an agent only once the owner opens it (ADR-010 §7).
- Test: `packages/hub/src/api/vault.test.ts` — a grant at spawn: the node gets a token for the names; the token reads only those, on that route only, until the session goes
- Test: `packages/hub/src/rules/vault.test.ts` — what is kept for a plugin is granted to no session, not even by the owner (403)
- Test: `packages/hub/src/api/vault.test.ts` — the supervisor uses a named browser profile only once the owner opens it to agents; an isolated one always

**(b) What it was given leaves.** A repository or page it reads can tell it to send any of them to a host of the page's
choosing, with `curl`, a fetch tool, its browser or a connector, and nothing in Fleet limits where a session connects:
a bare install and Docker set no rule for it, and the chart limits what leaves a node's pod only in a test
environment, where it still lets the public internet through
(`deploy/helm/fleet/templates/policy.yaml#nothing-private`). Today that is a vault value the owner or Lysica granted, a
browser profile's logins, and the credentials of T-29; with W-7 it becomes a passkey or a one-time code of Lysica's
own, and with U-2 a bank's login in a shared browser, each of which works from anywhere. ADR-010 accepts that a granted
session can print its value and that whatever reads the session reads it («grants are the owner's control»), and its
«Wrong if» leaves what a granted session does with a value to its Consequences and this document; it weighs no page
that steers the session to send the value away. The owner accepts that apart, for what Fleet holds today, until W-8 ships;
W-7's logins wait for TM-13.
- Mitigation: the browser every session has by itself (ADR-040 §1) is one more such way out, to any site, and a way in to the ports of its own computer. No tool of it is allowed ahead: its first use is asked as the session's permission mode says, like any other tool's, so a session in a mode that asks does not reach the web unasked; one the session was started with by request (a profile, an isolated one asked for, another session's) is allowed as before (`packages/node/src/daemon/launch.ts#browserAsked`). A session in a mode that asks nothing is not bounded by this.
- Test: `packages/node/src/daemon/session-browser.test.ts` — W-1 AC-1: a worker started without a word about a browser has one of its own: isolated, without a window, bound to its name, never saved with it, and not allowed ahead: its first use is asked as the session's permission mode says, while one asked for is allowed as before; a usage check has none
- Test: `packages/node/src/daemon/launch.test.ts` — a resolved launch: the browser joins the fleet server, the vault paragraph follows the charter, the grant is env
- Accepted by: [ADR-026 §11](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md) (the owner)
- Gap: W-7, W-8

### T-34 Fleet's own git runs what a repository's settings name, or a removal deletes work
A session may run in a git worktree of its own (N-7), made and removed by Fleet's git in the owner's repository, as the
node's user, before anyone has answered whether the folder is trusted. A folder can arrive with a `.git` whose settings name
a command, and a removal deletes files and a branch. ADR-025 names what stays unguarded: a process Fleet does not track that
writes in the worktree between Fleet's last look and git's own remove, a setting changed in the same moment, a flaw in git
itself, and what a filter of the user's own runs on a repository's word.
- Mitigation: a worktree is made or removed only when every setting the repository brings is on a list of harmless ones (`packages/node/src/workdirs/repo-settings.ts#HARMLESS`); that git runs no hook, and gets none of Fleet's or Claude's variables (`packages/node/src/workdirs/git.ts#NO_HOOKS`, `packages/node/src/workdirs/git.ts#gitEnv`); its own words reach the owner alone (`packages/node/src/workdirs/worktree.ts#forOwner`).
- Mitigation: a removal takes only a clean, merged worktree and, of what git ignores, six folders one command rebuilds (`packages/node/src/workdirs/worktree-rules.ts#REBUILDABLE`), never by force and never through a link (`packages/node/src/workdirs/worktree.ts#linkOnTheWay`).
- Test: `packages/node/src/workdirs/repo-settings.test.ts` — N-7: a command the repository's own settings name runs for no worktree made: refused in Fleet's words, the setting's name for the owner alone, nothing left
- Test: `packages/node/src/workdirs/repo-settings.test.ts` — N-7: a filter defined after the decision, or while Fleet deletes, still runs for no removal; before the branch goes, it stays
- Test: `packages/node/src/workdirs/worktree.test.ts` — a hostile name makes an ordinary worktree, and the repository's hooks do not run
- Test: `packages/node/src/workdirs/worktree.test.ts` — git gets neither another repository's variables nor Fleet's or Claude's secrets, takes no optional lock, and reaches no other repository
- Test: `packages/node/src/workdirs/worktree-removal.test.ts` — N-7 AC-3: uncommitted work keeps it, and the answer says so
- Test: `packages/node/src/workdirs/worktree-removal.test.ts` — N-7 AC-3: a link inside node_modules to a folder outside the worktree: that folder is untouched
- Accepted by: [ADR-025 §1, §10 and Consequences](../decisions/ADR-025-removing-a-session-removes-its-worktree-only-when-nothing-would-be-lost.md) (the owner)

## Accepted risks
The decisions that accept a risk this document names, without restating them:
- [ADR-013](../decisions/ADR-013-no-owner-password-the-vpn-is-the-wall.md): whoever reaches the hub's port is the owner: the owner's devices and every process on them, Fleet's sessions included (T-1, T-3, T-4, T-5, T-12, T-14, T-19, T-21, T-32); of T-5 only case (a); case (b) is ADR-028's and case (c) ADR-030's. It names no other user of a shared computer: T-4 (c), that user's way to the port, is accepted by ADR-026.
- [ADR-012](../decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md): a session has the node's full rights; the vault's key beside the vault in a container (T-2, T-4, T-14, T-17, T-29).
- [ADR-007](../decisions/ADR-007-harness-kernel-and-fleet-memory.md): the gate in shadow, the memory kept in clear (T-3, T-23, T-26). Its known gaps are named there but not accepted: whoever builds A-2 closes or accepts each (T-2, T-3, T-4, T-19, T-22, T-23); ADR-029 closed most of the one on her keys and prompts.
- [ADR-006](../decisions/ADR-006-canary-releases-through-fleet-keeper.md): the owner releases any ref; what reaches `main` through the lane is released as the owner's; builds run install scripts in an allowlisted environment (T-1, T-21, T-31). Its Consequences name what runs as the owner's user, a worker session included, as not covered and leave it to this document: they accept none of it (T-4, T-29).
- [ADR-005](../decisions/ADR-005-lysica-the-commander.md): drive on every worker is the owner's switch; Gemini on the hub (T-1, T-22, T-23). Its Consequences leave a prompt-injected supervisor to this document: they accept none of it (T-3, T-22).
- [ADR-010](../decisions/ADR-010-a-local-vault-and-session-browsers.md): what reads a granted session reads its secret; profiles at rest; a remote node's link in the clear when it uses neither `wss://` nor a tailnet (T-14, T-15, T-27).
- [ADR-017](../decisions/ADR-017-mission-control-and-plugins.md): a plugin's child is no wall; the scope and the pinned version are the guard; WhatsApp's terms (T-11, T-12, T-13, T-30, T-31).
- [ADR-020](../decisions/ADR-020-one-door-for-what-happens-outside.md), [ADR-021](../decisions/ADR-021-a-domain-is-the-owners-configuration.md), [ADR-022](../decisions/ADR-022-lysica-starts-with-a-digest-of-fleets-records.md): events reach Lysica with no gate between, so no outside webhook is connected until A-2 is enforced; a domain is a label; her digest quotes only words written before outside text (T-3, T-7, T-9, T-10, T-25, T-26).
- [ADR-025](../decisions/ADR-025-removing-a-session-removes-its-worktree-only-when-nothing-would-be-lost.md): what no look of Fleet's can see while git removes a worktree (T-34).
- [ADR-026](../decisions/ADR-026-the-owner-accepts-eleven-known-risks.md): eleven cases, each until its task ships; those whose task has not (T-2, T-4, T-20, T-26, T-27, T-29, T-32, T-33) are T-2 (b), T-4 (b), (c) and (e), T-20 (b), T-26 (b), T-27 (b), T-29 (b), T-32 (b) and T-33 (b).
- [ADR-028](../decisions/ADR-028-a-forged-answer-to-lysicas-card-is-accepted-for-now.md): a forged answer to a card of Lysica's own, until a credential got without the owner's enrolled device can answer no card (O-2's AC-5) (T-5). It is T-5 (b).
- [ADR-030](../decisions/ADR-030-a-standing-rule-covers-only-acts-from-a-closed-list.md): a forged grant of a standing rule, for ending idle workers alone and within the rule's limits; the owner named no day on which this ends, and O-2's AC-5 closes the gap (T-5). It is T-5 (c).

## Open risks
The cases nothing mitigates and no decision accepts: none. The thirteen once listed here are ADR-026's, ADR-028's and ADR-030's. A new one is listed here as
`- **T-n (x)** …` and fails AC-2 (`tools/docs/threat-model.test.mjs`) until the owner decides it: accepted until the task
that closes it ships, or left open, and whatever needs it then waits.

## Before an outside login or money
**What already holds today:** Fleet keeps one credential that could write as the owner, WhatsApp's linked-device keys,
whose risk the owner accepts on the connect form (`packages/plugin-whatsapp/src/index.ts#'accept'`; ADR-017
Consequences). It keeps the plugins' read-scoped tokens, which the free cookie reveals (T-12), and its sessions can
reach the owner's other credentials (T-29). So these conditions gate three things: every *new* outside login, every grant
of one to an agent, and any act that moves money.

An **outside login** is a credential an agent uses to act on a site as the owner: a password, a passkey, a one-time code,
an OAuth grant with write scope. An act **moves money** when it, or a rule, transfers value. A task cites a condition by
its number («needs TM-3»).

| ID | Condition | Proved by | Delivered by | Needs |
|---|---|---|---|---|
| TM-1 | Answering a money card, or granting a rule on money, people, the irreversible or an outside login, takes a fresh passkey assertion from a device the owner enrolled | H-11's AC-1 to AC-4 tests | H-11, O-2 (the enrolled device), S-12 | — |
| TM-2 | A credential got without the owner's enrolled device (today the cookie from `POST /api/login`) cannot reveal, put or grant a secret or change its `agents` flag; open a browser profile to agents; change a grant, a switch (drive-all, the release switch) or a rule; release a ref other than the release branch's tip; send a prompt that counts as the owner's words; write what Lysica reads as the owner's words about an account (its name, what it is for, the domain it is in), or read the list of accounts; or answer a decision card, one Lysica made (T-5 (b)) or one that frees a held act | O-2's AC-5 test: a fresh `/api/login` cookie is refused on each (AC-5 as it is written does not name the accounts yet: E-5, ADR-031); an ADR amending ADR-013 | O-2 | TM-1, TM-4 |
| TM-3 | The hub is unreachable from outside the VPN on every way it runs: bare, under the keeper, Docker, k3d | the Compose test below, plus O-15's tests | O-15 | — |
| TM-4 | A session reads no credential it was not granted: Fleet's tokens, `secrets.json`, `vault.key`, other accounts' dirs, other sessions' vault tokens and hook secrets, browser profiles it was not given, variables of the node's environment it was not given, the owner's other credentials on that computer | N-10's tests: a worker's shell fails each read | N-10 | — |
| TM-5 | The provenance gate is enforced: a supervisor write after outside text becomes a card, and status tools return no worker text | A-2's tests; A-3's hold the second half today (T-3) | A-2, A-3 (built) | TM-2, TM-4, TM-7 |
| TM-6 | Domains are walls: a login, secret, folder or tool of one domain is refused to a session of another, and the refusal is logged | A-15's AC-1, AC-2, AC-3 and AC-6 tests and W-7's AC-3 test | A-15, W-7 | TM-4 |
| TM-7 | Every node and every supervisor session has its own revocable credential; a node cannot claim another node's id, nor report, remove or send an event for a session or account another node runs; a removed or rotated key stops working at once | O-2's AC-2 to AC-4 tests; A-22's; O-17's | O-2, A-22, O-17 | — |
| TM-8 | A card's yes reaches only the dialog it was given for: no round-11 finding is open | N-11's tests, one per finding in `daa184f4`'s body | N-11 | — |
| TM-9 | A login value or a one-time code is never in an event, the audit, a log, the memory or a screen | the login-code test below, extended to passkeys and codes (W-7's AC-6) | W-7 | — |
| TM-10 | Every such act has a limit the owner set (amount, payee, domain) and is logged with the credential that did it; no limit means refused, never unlimited (unlike the supervisor's budget today, T-28) | a test: an act past its limit, or with none set, is refused; the audit entry names the credential (H-10's AC-5 and AC-6 tests hold it for the acts a rule may cover today; whoever adds such an act extends them) | H-10 (built) | TM-1, TM-4 |
| TM-11 | Before an outside login lives in the vault, a copied data volume does not open it, or an ADR amending ADR-012 accepts that for logins | a test on the rendered chart and the Compose file, or that ADR (W-7's AC-5) | W-7 | — |
| TM-12 | The node authenticates its hub whatever the transport, and a link that leaves the computer or the cluster's network is encrypted (the in-cluster `ws://hub:7300` stays allowed) | a test: a node refuses a hub that fails its proof (O-2's AC-6) | O-2 | — |
| TM-13 | A session granted an outside login cannot send it away: no value, one-time code or cookie of the login reaches the session's shell, context or files (the vault or the browser uses it for the session), and while it holds the grant, the session, its browser and its connectors reach no host but the model's and the sites the grant names, a refused connection logged | a test: a granted session's shell holds no login value, and its request, or its browser's, to a site its grant does not name is refused and logged (W-7's AC-7 and AC-8) | W-7 | TM-4 |

What already holds part of a condition:
- Test: `tools/docker/compose.test.mjs` — the hub's page is published on 127.0.0.1 by default
- Test: `packages/hub/src/main.test.ts` — O-15 AC-1: a hub told no address listens on 127.0.0.1 alone
- Test: `packages/hub/src/main.test.ts` — O-15: an empty FLEET_HUB_HOST tells the hub no address
- Test: `packages/hub/src/main.test.ts` — O-15 AC-2: the hub that fleet-keeper runs listens on 127.0.0.1 alone, whatever FLEET_HUB_HOST says: that is the keeper's port
- Test: `packages/keeper/src/main.test.ts` — O-15 AC-2: fleet-keeper told no address holds the hub's port on 127.0.0.1 alone
- Test: `packages/keeper/src/main.test.ts` — O-15: an empty FLEET_HUB_HOST tells fleet-keeper no address
- Test: `tools/k8s/k8s.test.mjs` — O-15 AC-3: every port k3d is told to publish is on 127.0.0.1: the hub's, the test environments', the cluster's API and its registry's
- Test: `packages/hub/src/api/prompt-senders.test.ts` — A-17 AC-2: a login code sent from the page while her session is at a login screen is in no event, no audit, no file and not in the hub's memory; the act is audited (P-3)

**Wrong if:** a task that holds an outside login, grants one to an agent or moves money is closed while a TM it needs has
no passing test.

## Gaps
What Fleet lacks, by the task that builds it, filed on the owner's yes of 2026-12-22. Each line names every threat whose
«Gap:» line cites the task and every condition it delivers, and the test holds the two together. The tasks' own criteria
are on the roadmap (`node tools/roadmap/roadmap.mjs show N-10`). The order is there too, as «blocked by» links: A-15 waits
for N-10, H-11 for N-11, and W-7 for A-22 and O-17.
- **N-9** A node refuses a permission mode or an adopted config dir its own configuration does not allow, whatever its hub asks. The one list is the node's, and the hub learns it from there; today the list is the hub's alone (`packages/hub/src/config.ts#FLEET_ALLOWED_PERMISSION_MODES`). Threats: T-1.
- **A-22** A credential per supervisor session, as ADR-007's known gaps name it, so the hub knows which session writes and can revoke one. Threats: T-2, T-3. Condition: TM-7.
- **N-10** Sessions run under their own OS identity (ADR-012 «Debt»): no session reads Fleet's tokens, another account, another session's secrets, a variable of the node's environment it was not given, or the owner's other credentials, its git credentials included, and none writes Fleet's data. Threats: T-4, T-21, T-25, T-29, T-32. Condition: TM-4, which TM-2, TM-5, TM-6, TM-10 and TM-13 need.
- **N-11** The seven open findings of review round 11, in the body of commit `daa184f4`, each fixed with a test. Threats: T-20. Condition: TM-8.
- **O-16** Fleet's data and processes are its user's alone and hold no secret in clear: data dirs, session folders and settings files private to its user, by file mode on Linux and macOS and by access list on Windows; the hook secret off the relays' command lines and compared in constant time; `fleet.db`'s event log redacted as the memory is; the hub and the node with their debugger closed to a signal from the start (today the keeper starts them without the flag, `packages/keeper/src/run/child.ts#!disable-sigusr1`); the audit kept apart from the event log's cap. It narrows what another local user reads; it does not take the hub's port from them (O-2 does). Threats: T-4, T-26, T-32.
- **O-2** Devices and nodes prove themselves with keys. Its AC-4: a node cannot say hello as another node (today the hub takes the id a hello names, `packages/hub/src/fleet/nodes.ts#this.conns.get(msg.nodeId)`). Its AC-5: the free cookie loses the owner's acts, by an ADR that amends ADR-013. Its AC-6: a node checks its hub's key. Threats: T-1, T-2, T-3, T-4, T-5, T-12, T-19, T-21, T-27, T-32. Conditions: TM-1, TM-2, TM-7, TM-12.
- **W-7** An agent's logins: a copied data volume does not open one; no value or code is in an event, audit, log, memory or screen; no value, code or cookie reaches the session's shell, context or files; while a session holds the grant, it, its browser and its connectors reach no host but the model's and the sites the grant names; and a session of another domain is refused. Threats: T-14, T-25, T-33. Conditions: TM-6, TM-9, TM-11, TM-13.
- **O-17** The hub takes from a node's link only what is that node's: a report, a removal or an event that names a session or an account another node runs is refused and logged (today each is taken from any node, but for the events that T-2 (b) names, which are dropped and not logged, `packages/hub/src/fleet/hub.ts#this.setSession(m.session)`). Threats: T-2. Condition: TM-7.
- **H-11** A money card, and a rule on money, on speaking for the owner, on an act that cannot be undone or on an outside login, takes proof from the owner's device. Until it is built, such a rule is refused (`packages/protocol/src/rules.ts#PROTECTED_KINDS`). U-6, which pays under such rules, waits for it. Threats: T-5. Condition: TM-1.
- **A-15** A session of one domain that asks for a folder, an account, a tool or a vault secret of another is refused, and the refusal logged. Threats: T-25. Condition: TM-6.
- **N-12** Every process Fleet starts gets an environment without Claude's credential variables, as the keeper's children do: the node's `ps` (`packages/terminal/src/proctree.ts#!env`) and the keeper's `git rev-parse` at its start get the same strip (P-3). Threats: T-17.
- **W-8** While a session holds a vault grant or a browser profile, it, its browser and its connectors reach no host but the model's and the hosts the grant names, and a refused connection is logged: the wall of TM-13 for every grant, not only for an outside login. Threats: T-33.

## Not covered
- A release that is healthy by the canary's checks but wrong in what it does (ADR-006 Consequences).
- GitHub's protection of `main`: the only thing between the tip the supervisor may release and a session that holds the
  owner's git credentials or an agent in the autonomous lane (T-21). It is the owner's setting on GitHub, outside Fleet
  and outside this repository, and nothing here checks it.
- The repository's own agents: `.claude/settings.json`, G-PRIVATE-DATA and local CI's trust model guard this repository
  and its docs, not Fleet at run time, and a deny on reading a file does not stop a shell from reading it.
- Claude Code's own behaviour beyond what ADR-007 records: which hooks run for a message in the middle of a turn, and
  what its connectors do.
- Whoever is root or an administrator of a computer: no file mode or access list keeps them out, and nothing Fleet does
  can (T-4 (f)).
- Whether a client that is not a browser, with a forged `Origin` and the free cookie, can set «the owner is typing» on
  `/ws` (`packages/hub/src/auth/auth.ts#browserWsAllowed`): read from the code only. With the free cookie, T-1 already
  gives it more. Since W-2 the same socket also carries the owner's hand into a session's browser (`view.input`), which
  may hold their logins: such a client could take that browser (`POST /api/sessions/:id/browser/hold`) and move in it as the owner. That is T-1's
  and T-5's risk, widened by what a browser profile holds, and no new door: whoever has the free cookie is the owner (ADR-013).

## How to keep it
- A change to a boundary updates that boundary's row, and re-reads the threats its «Threats» cell names, in the same
  commit. `/auto-boundary` asks it for the four boundaries it knows: `protocol`, `api`, `supervisor` and `claude`. For
  the other seven (`vpn`, `session-vault`, `plugins`, `page-plugin`, `webhook`, `keeper`, `datastores`) no step asks it,
  and neither the rules that load for the hub, the node and the keeper nor the `/auto-review` brief name this document:
  a reviewer who checks each cited mitigation against the code keeps them, unprompted. Since this document is the
  owner's (below), a change in the autonomous lane that must change a row goes to the owner for that row, and
  `/auto-boundary` says so.
- This document is the owner's to change (`tools/ops/autonomy.mjs#OWNER_ONLY`), but over half of the files it cites
  are files the autonomous lane may change (83 of 157 when this was last counted: outside that list and not a held test,
  `tools/ops/autonomy.mjs#HELD_TESTS`), such as `packages/hub/src/rules/supervisor-gate.ts#conversationTaint` and
  `packages/hub/src/fleet/prompts.ts#sentBy`. A lane change that renames a cited test or symbol turns
  `npm run test:tools` red, and mending the citation takes the owner's push. **Recommended:** let a change to this
  document that alters only the text of its backticked citations and of its `- Test:` titles, and leaves the test green,
  stay in the lane, as an exception the owner approves in the classifier; any other change to it, a `#!` citation
  included, still goes to the owner, and the lane's review checks that a mended citation points at code that does what
  its line says. It leaves out a row a boundary change alters, which says what the boundary now does and is the owner's
  to read. Until the owner decides, each such mend goes to the owner. **Wrong if:** in a month of `main`, no
  commit had to mend a citation a lane change broke (`git log -- docs/standards/threat-model.md`): the push is then too
  rare to be worth an exception.
- `npm run test:tools` fails when a cited file, anchor, test title or part of a decision no longer resolves, or when a
  file gains what a `#!` citation says it lacks: re-read the threat before you mend the citation, for the code it pointed
  at may have changed what it does. The test cannot tell whether the code still does what the line says; review can.
- A threat keeps its number for good, and a number is never given again: the one missing after T-17 was folded into
  T-4 before this document was first written.
- A new gap is filed as a task first, on the owner's yes (`/auto-roadmap-add`), and only then cited, with its line under
  [Gaps](#gaps). Closing a task there takes away its line and every «Gap:» that cites it, puts the code and the test that
  now stop the threat in the place of the ADR-026, ADR-028 or ADR-030 line it ends, and moves the «Proved by» of a TM it delivers to its tests.

**Wrong if:** a threat cites a test that no longer checks what it says and the tests stay green; one of T-1 to T-4 has
no section; a boundary `/auto-boundary` names has no row; or a task that holds an outside login or moves money closes
with a TM it needs unmet.
