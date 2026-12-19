# Fleet: run your whole life by talking to Lysica

This is what Fleet is for. It is the first thing a person or an agent reads here, and every change is judged against
it (`CLAUDE.md`, «North star»). The pitch takes five minutes to say aloud; the sections after it are for builders.

## The pitch

### The problem (0:00)
One person now runs several lives at once: more than one job, a business on the side, a household, money, trips, and a
partner whose calendar has to agree with theirs. Each life has its own inboxes, chats, repositories, accounts and
deadlines. AI agents can already do much of that work, but each one lives in its own window, forgets what the others
know, and stops when its account runs out. So the person becomes the switchboard: carrying context from tool to tool,
checking what each agent did, and noticing too late the one thing that needed a decision.

### The idea (0:45)
Fleet is a private chief of staff. You talk to one person, **Lysica**, from your phone, the way you would call an
assistant. She knows your domains (each job, the business, the household), remembers what you told her, and turns what
you say into work: she starts agents on your own computers, gives each one a brief and a way to check that it is done,
watches them, and comes back with either the result or one clear question. You run your day by talking, glancing and
deciding.

### The three things you touch (1:30)
1. **Your voice.** «Lysica, the integration tests at work are failing, have someone look. And find three options for
   the trip in March, inside the budget, on dates my wife is free.» You say it while walking. She answers aloud, in a
   sentence or two, and does the rest in the background.
2. **The live map.** One page shows everything that is happening as a graph that moves: Lysica at the centre, your
   domains around her, every agent a node, edges that light up as work flows, a node that turns amber when it waits
   for you. In ten seconds you know what your fleet is doing, on which computer, on which account, and what it
   finished. It will be built with [React Flow](https://reactflow.dev/), the owner's choice.
3. **Decision cards.** An agent never interrupts you with a terminal. When something needs you (pay this, send this
   message, merge this, pick one of these three flights) Lysica builds a card: what it is, why now, the options, what
   each costs, what she recommends, and how it is undone. One tap decides. Anything that moves money, speaks for you to
   another person or cannot be undone always waits for a card. Everything else she does, and logs.

### What is underneath (3:00)
- **It is yours.** Fleet runs on your own computers, inside your own private network, on your own accounts, each
  logged in by you. It never reads or stores a Claude credential. Your other secrets sit encrypted on your machine,
  and an agent gets only the ones you grant it. There is no Fleet service: the only outside parties are the model providers you chose (Claude for the agents,
  Gemini for her voice).
- **It keeps going.** Fleet holds several Claude subscriptions; when one runs out, the work moves to another and the
  conversation continues. It updates itself with a canary and goes back if the new version fails.
- **Domains are walls.** Work for one employer never sees the files, tools or secrets of another, or of your home.
- **It grows by plugging in.** Every part is a component behind one door (fractal component architecture, held by
  gates that fail the build). A new ability (a bank feed, a calendar, a chat channel, a new kind of card) is a new
  component; nothing else changes.
- **Anyone can run their own.** Nothing about its owner is in the code: domains, people, accounts, channels and how
  much autonomy each kind of act gets are configuration. Clone it, describe your own life, run your own Fleet. One
  owner per Fleet: it is a tool you own, never a service you join.

### Where it stands (4:00)
Working today: Claude Code sessions on several computers, driven from one page that installs on a phone; rotation
between accounts; Lysica, always awake, with a voice, a memory and tasks that carry their own done-check; the vault;
browsers that keep your logins; releases that roll themselves back. Still to build: a hands-free conversation on the
phone, the live map, decision cards, domains, and the connections to the rest of a life (mail, calendar, chat, money).

### The measure (4:40)
A week in which the owner ran work, home and money from the phone, by voice, never opened a terminal, and nothing
happened that they had not asked for or approved.

## The six tests (what a builder checks)
| Test | A change is right when |
|---|---|
| **Talk** | the owner can ask for it, and hear the result, by voice on the phone, without a terminal |
| **See** | what it does shows live on the map: who, on which computer and account, in what state |
| **Decide** | what needs the owner arrives as a decision card (what, why, options, cost, recommendation, undo), answered in one tap |
| **Own** | it runs on the owner's devices and accounts, nothing leaves without a grant, and a domain never sees another's files, tools or secrets |
| **Extend** | it is a component behind one door; a new ability plugs in and nothing else changes |
| **Reuse** | nothing about this owner is in code: domains, people, accounts, channels and autonomy rules are configuration |

A change names the test it moves. One that moves none is maintenance: it stays small. The tests rank what to build;
they never outrank the ⛔ list, the scope rules or the Laws, and they do not excuse building ahead of need (Law 3).
`CLAUDE.md` carries this table in the same words: change both together.

## Where Fleet stands, piece by piece
| Piece | Today | Missing |
|---|---|---|
| Talk | Lysica's page speaks her replies and transcribes recordings (Gemini, on the hub); the page installs on a phone | a hands-free, continuous conversation; spoken answers short enough to hear while walking |
| See | a dashboard of session cards with live terminal previews, led by what needs the owner | the map: a React Flow graph of Lysica, domains, agents and tasks, animated from the hub's events |
| Decide | one-click answers for Claude Code's own questions (approve, trust a folder, switch account), Lysica's suggestions, tasks the owner confirms | one card shape for every decision, built by Lysica, with options, cost, recommendation and undo; autonomy rules per kind of act |
| Own | the scope rules P-1…P-5, the vault with grants per session, browser profiles the owner opens to agents, a hub the owner publishes only inside their VPN ([`hosting.md`](hosting.md)) | domains as walls (folders, tools, secrets, accounts per domain); proof on the device that the owner made an irreversible decision |
| Extend | sixteen packages on four levels, doors and levels held by `G-FCA` | ports for the new kinds of part: a channel in, a card kind, a domain's tools |
| Reuse | settings come from the environment; no personal data in the repository (`G-PRIVATE-DATA`) | domains, people and autonomy rules as the owner's configuration, with an empty Fleet that works out of the box |
| Life | Claude Code sessions in repositories; browsers with the owner's logins; MongoDB and Postgres ready | mail, calendar, chat and money coming in as events Lysica triages; her speaking to other people through the owner's channels |

## Build order (proposed: it binds nothing until the owner turns it into `roadmap` issues)
1. **Decision cards.** They carry the safety of everything after: no act on money or toward another person exists
   without one. They generalise what «Needs you» and suggestions already do.
2. **The live map.** The hub already emits every state change as an event; the map is a view of them.
3. **Domains.** The walls, and the configuration that makes Fleet someone else's as easily as the owner's.
4. **Hands-free voice on the phone.**
5. **Connections to life,** one at a time, each a component behind a port, each act behind a card.

## Decisions this vision still needs
The owner's first sketch of the architecture named some technologies. None is decided: a draft binds nothing (Law 5),
and each gets an ADR before it is built.
- **The phone:** a native app, or the installable web page Fleet already has.
- **Workflows:** a state-machine library, or the hub's task records with their done-checks.
- **Proof for irreversible decisions:** today whoever reaches the hub inside the VPN is the owner (ADR-013). Before a
  card can move money, the owner's device must prove the tap was theirs (a passkey or the device's biometrics; roadmap
  O-2).
- **Claude logins:** the sketch kept Claude session cookies in the vault. P-3 forbids it and the vault refuses them;
  that stays.
- **Other people:** a partner or a colleague is someone Lysica writes to through the owner's own channels, on a card.
  They never get a login (P-1).

**Wrong if:** a change reaches `main` that moves none of the six tests and is not maintenance, or an act that moves
money, speaks for the owner or cannot be undone happens without a card the owner answered.
