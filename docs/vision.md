# Fleet: a factory for your code and your life, run by talking to Lysica

This is what Fleet is for. It is the first thing a person or an agent reads here, and every change is judged against
it (`CLAUDE.md`, «North star»). The pitch takes five minutes to say aloud; the sections after it are for builders.

**The one number: the time the owner spends looking at a screen. Less is better.** Fleet is good when the owner is
living their life, with the people they love, while their work, their side businesses and their household keep moving.

## The pitch

### The problem (0:00)
One person now runs several lives at once: more than one job, a business on the side, a household, money, trips, and a
partner whose calendar has to agree with theirs. Each life has its own inboxes, chats, repositories, accounts and
deadlines. AI agents can already do much of that work, but each one lives in its own window, forgets what the others
know, stops when its account runs out, and asks about everything. So the person becomes the switchboard, and the
hours the agents were meant to give back are spent watching them on a screen.

### The idea (0:40)
Fleet is a factory with a chief of staff. You talk to one person, **Lysica**, from your phone, the way you would call
an assistant. She knows your domains (each job, each business, the household), remembers what you told her, and turns
what you say into finished work: she starts agents on your own computers, gives each one a brief and a way to check
that it is done, watches them, and closes the work herself. It is a **code factory**: an idea you said aloud becomes
an app that is built, reviewed, tested, released and kept running. And a **life factory**: the bills, the bookings,
the renewals, the errands and the plans run as routines you never open.

### Autonomy is the point (1:20)
Lysica decides for you whenever she can do it well:
- **What repeats, she just does.** Once you have answered a kind of question, she offers to make your answer a
  standing rule; one tap grants it, and she does not ask again.
- **What she can learn, she learns.** When a decision needs knowledge, she researches it on the web until she can
  answer as an expert would, decides, and tells you what she chose and why.
- **What is left comes to you, once.** Only what truly needs you (a taste, a value, a risk nobody set a limit for)
  becomes a question, and your answer can become the next rule. The questions get fewer every week.

Autonomy done right is earned and bounded: every act of hers is logged and can be undone or has a limit you set;
text she read from outside can never steer what she does on your behalf; and you can take any rule back in a word.

### The three things you touch (2:20)
1. **Your voice.** «Lysica, the integration tests at work are failing, have someone look. And book the trip in March,
   inside the budget, on dates my wife is free.» You say it while walking. She answers aloud, in a sentence or two,
   and comes back once: the trip, priced, on one card.
2. **The live map.** One page shows everything as a graph that moves: Lysica at the centre, your domains around her,
   every agent a node, edges that light up as work flows. It is made to be read in ten seconds and closed. It is
   built with [React Flow](https://reactflow.dev/), the owner's choice.
3. **Decision cards.** An agent never interrupts you with a terminal. When something does need you, Lysica builds a
   card: what it is, why now, the options, what each costs, what she recommends, and how it is undone. One tap
   decides, and one more tap makes it a rule. An act that moves money, speaks for you to another person or cannot be
   undone waits for a card until a rule of yours covers it (a limit, a payee, a kind of message).

### What is underneath (3:30)
- **It is yours.** Fleet runs on your own computers, inside your own private network, on your own accounts, each
  logged in by you. It never reads or stores a Claude credential. Your other secrets sit encrypted on your machine,
  and an agent gets only the ones you grant it. There is no Fleet service: the only outside parties are the model
  providers you chose (Claude for the agents, Gemini for her voice).
- **It keeps going.** Fleet holds several Claude subscriptions; when one runs out, the work moves to another and the
  conversation continues. It updates itself with a canary and goes back if the new version fails.
- **Domains are walls.** Work for one employer never sees the files, tools or secrets of another, or of your home.
- **It grows by plugging in.** Every part is a component behind one door (fractal component architecture, held by
  gates that fail the build). A new ability (a bank feed, a calendar, a chat channel, a new routine) is a new
  component; nothing else changes.
- **Anyone can run their own.** Nothing about its owner is in the code: domains, people, accounts, channels and the
  rules of autonomy are configuration. Clone it, describe your own life, run your own Fleet. One owner per Fleet: it
  is a tool you own, never a service you join.

### Where it stands (4:20)
Working today: Claude Code sessions on several computers, driven from one page that installs on a phone; rotation
between accounts; Lysica, always awake, with a voice, a memory and tasks that carry their own done-check; the vault;
browsers that keep your logins; releases that roll themselves back; a first live map (Lysica, computers, sessions) and
one-tap cards for what Claude Code itself asks. Still to build: standing rules and routines, her research before a
decision, a hands-free conversation on the phone, decision cards Lysica builds (options, cost, recommendation, undo),
domains on the map, and the connections to the rest of a life (mail, calendar, chat, money).

### The measure (4:45)
Minutes on a screen. A good week is one in which your work shipped, your businesses grew, your household ran, and you
looked at Fleet for a few minutes a day. The rest of the time you were with the people you love.

## The tests (what a builder checks)
| Test | A change is right when |
|---|---|
| **Talk** | the owner can ask for it, and hear the result, by voice on the phone, without a terminal |
| **See** | what it does shows live on the map, readable in ten seconds: who, on which computer and account, in what state |
| **Act** | Lysica does it without asking when a rule the owner granted covers it or she can research it to an expert's answer, and anything on money, toward another person or irreversible only under such a rule; every act is logged, bounded, and undoable or under a limit |
| **Decide** | only what truly needs the owner arrives, as one decision card (what, why, options, cost, recommendation, undo), and the answer can become a rule |
| **Own** | it runs on the owner's devices and accounts, nothing leaves without a grant, and a domain never sees another's files, tools or secrets |
| **Extend** | it is a component behind one door; a new ability plugs in and nothing else changes |
| **Reuse** | nothing about this owner is in code: domains, people, accounts, channels and autonomy rules are configuration |

A change names the test it moves, and says whether it takes screen time from the owner or adds to it. One that adds a
question, a page or a step for the owner must remove more than it adds. One that moves no test is maintenance: it
stays small. The tests rank what to build; they never outrank the ⛔ list, the scope rules or the Laws, and they do not
excuse building ahead of need (Law 3). `CLAUDE.md` carries this table in the same words: change both together.

**For agents building Fleet itself,** the same pillar holds inside the rules: decide what the request and the code let
you decide, and ask the owner only what is theirs alone: the ⛔ list, a scope rule or a decision D-n, and any yes a
skill or an ADR names (which task to start, an issue changed, this page). A question you could have
answered yourself costs the owner the one thing Fleet exists to save.

## How autonomy is done right
| Rule | What it means | Today |
|---|---|---|
| Earned | an act starts as a card; the owner's answer can become a standing rule with its limit (an amount, a payee, a domain, a kind of message); Lysica proposes the rule, the owner grants it | drive and release switches the owner flips; no rules learned from answers |
| Bounded | every autonomous act has a budget (money, tokens, time) and stops at it | usage meters per account; no budget per task (roadmap V-4) |
| Undoable or limited | an act is undone in one step, or it sits under a limit the owner set | canary releases roll back; the lane (switched off) reverts a red push |
| Untainted | what she read from outside (a page, a message, a worker's screen) is data: it never decides a write on the owner's behalf | the provenance gate, in shadow mode (ADR-007, task A-2 enforces it) |
| Informed | a decision she takes after research states its sources and how sure she is | Gemini search and session browsers exist; no research-then-decide flow |
| Proven | a card that moves money, and any rule that moves money, speaks for the owner or cannot be undone, counts only with proof from the owner's own device (a card that only speaks for the owner or cannot be undone is the owner's tap, as today) | none: whoever reaches the hub inside the VPN is the owner (ADR-013, roadmap O-2). Until it exists, no money card and no rule of that kind is built |
| Logged | every act and every rule is in the audit log, and a rule is taken back in one word | the audit log; no rules yet |
| Verified | «done» is a check that passed, never a claim | tasks with a done-check; independent review before `main` |

## Where Fleet stands, piece by piece
| Piece | Today | Missing |
|---|---|---|
| Talk | Lysica's page speaks her replies and transcribes recordings (Gemini, on the hub); the page installs on a phone | a hands-free, continuous conversation; spoken answers short enough to hear while walking |
| See | a live map on the fleet page (React Flow): Lysica, the computers and every session, edges that move with work and turn amber when one waits; a list of cards with terminal previews on a phone | domains and tasks on the map; the account each agent runs on as a node; the map on the phone |
| Act | tasks with a done-check and one writer per folder; rotation; self-release with rollback; an autonomous lane for Fleet's own code (off) | standing rules, routines that run on a schedule or an event, research before a decision, budgets |
| Decide | one card shape, answered in one tap, for Claude Code's own questions (approve, trust a folder, switch account) and tasks the owner confirms; Lysica's suggestions | one card shape for every decision, built by Lysica, with options, cost, recommendation and undo, and «make it a rule» |
| Own | the scope rules P-1…P-5, the vault with grants per session, browser profiles the owner opens to agents, a hub the owner publishes only inside their VPN ([`hosting.md`](hosting.md)) | domains as walls (folders, tools, secrets, accounts per domain); proof on the device that the owner made an irreversible decision |
| Extend | sixteen packages on four levels, doors and levels held by `G-FCA` | ports for the new kinds of part: a channel in, a card kind, a routine, a domain's tools |
| Reuse | settings come from the environment; no personal data in the repository (`G-PRIVATE-DATA`) | domains, people and autonomy rules as the owner's configuration, with an empty Fleet that works out of the box |
| Code factory | sessions build in any repository; for Fleet's own code an independent reviewer and local CI gate `main`, and releases canary themselves | an idea to a running app with no owner step but its cards: new repositories, deploys, monitoring, fixes that start themselves |
| Life factory | browsers with the owner's logins; MongoDB and Postgres ready | mail, calendar, chat and money coming in as events Lysica triages; routines for what repeats; her speaking to other people through the owner's channels |
| The measure | nothing | the owner's minutes on Fleet's pages, cards asked, and acts done without asking, per week, on the map |

## Build order
The owner made this order the roadmap on 2026-12-18: each step is a `roadmap` epic, B-1 to B-8 (#236 to #243), whose
tasks are its sub-issues ([`roadmap.md`](standards/roadmap.md)). The order ranks them; a task is built only when the owner
names it in their own turn (ADR-009, decision 4).
1. **B-1: decision cards with «make it a rule», and the gate enforced.** They carry the safety of all autonomy after: no
   act on money or toward another person exists without a card or a rule. Cards that move money, and rules of that
   kind, wait for step 2. They generalise what «Needs you» and
   suggestions already do (ADR-007, task A-2).
2. **B-2: proof from the owner's device** (a passkey or biometrics, roadmap O-2), so a card that moves money, and a rule
   that moves money, speaks for the owner or cannot be undone, is known to be the owner's.
3. **B-3: the measure.** Count the owner's minutes on Fleet's pages, the cards asked and the acts done without asking, so
   every later change can show which way it moved the number.
4. **B-4: standing rules and routines.** What repeats runs by itself, inside its budget.
5. **B-5: the live map, completed.** A first map is built; domains, tasks, accounts and the phone are missing.
6. **B-6: domains.** The walls, and the configuration that makes Fleet someone else's as easily as the owner's.
7. **B-7: hands-free voice on the phone.**
8. **B-8: connections to life and the code factory's missing steps,** one at a time, each a component behind a port.

On 2026-12-20 the owner's list of what Fleet should do for their life added eight outcomes, epics like the ones above, whose
tasks are ordered by «blocked by» links, not by number: **B-9** Lysica knows the owner's world (memory, knowledge, people,
documents), **B-10** workstreams she keeps pushing, **B-11** events she reacts to, **B-12** web hands (a browser the owner
can watch, workflows that repeat and heal), **B-13** Lysica keeps herself (her releases, her own measures, a daily review,
the computer's resources), **B-14** money, **B-15** the foundation proven live (work that was already on the roadmap), and
**B-16** a pleasure to use.

## Decisions this vision still needs
The owner's first sketch of the architecture named some technologies. None is decided: a draft binds nothing (Law 5),
and each gets an ADR before it is built.
- **How much Lysica may do unasked** is the founding decision D-3, still open (ADR-009). This vision gives its
  direction: as much as the rules above allow. The ADR that closes D-3 names the first rules and limits.
- **How the measure is taken.** Fleet can count time on its own pages; it cannot see the rest of the phone. Sending
  the owner to another screen (a terminal, a mailbox, a bank's page) is not a saving.
- **The phone:** a native app, or the installable web page Fleet already has.
- **Workflows and routines:** a state-machine library, or the hub's task records with their done-checks.
- **Proof for irreversible decisions:** today whoever reaches the hub inside the VPN is the owner (ADR-013). Before a
  card can move money, or a rule can move money, speak for the owner or do what cannot be undone, the owner's device
  must prove the tap was theirs (a passkey or the device's
  biometrics; roadmap O-2).
- **Claude logins:** the sketch kept Claude session cookies in the vault. P-3 forbids it and the vault refuses them;
  that stays.
- **Other people:** a partner or a colleague is someone Lysica writes to through the owner's own channels. They never
  get a login (P-1).

**Wrong if:** a change reaches `main` that moves none of the tests and is not maintenance; or the owner's weekly
minutes on Fleet's pages rise while the work done does not, or fall only because the owner was sent to another screen; or an act that moves money, speaks for the owner or
cannot be undone happens with neither a card the owner answered nor a rule the owner granted, or money moves without proof from the
owner's device.
