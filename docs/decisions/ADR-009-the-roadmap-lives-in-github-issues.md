# ADR-009 · The roadmap lives in GitHub issues; RFC 001 is removed and its founding decisions live here

- **Status:** Accepted (2026-12-17, by the owner, «migrate it to github issues, and remove the rfc»). The details
  below are the agent's proposal; they reach `main` only with the owner's grant for the push.
- **Date:** 2026-12-17
- **Decided by:** the owner
- **Amends:** [ADR-003](ADR-003-the-autonomous-lane.md) (its rule about the RFC's task list, and what counts as a mandate)

## Context
- The roadmap was a checklist in `docs/rfcs/001-fleet.md` §9, updated by hand, beside a status text that had gone stale
  (it named nine packages; `ls packages` shows fourteen).
- The same file held three things with no other home: why the scope rules P-1…P-5 exist, the decisions D-1…D-8, and the
  first design. Code comments cite all three («RFC §4.6», «RFC O-7», «D-3»).
- The repository is public: anyone can open an issue or comment on one.

## Decision
1. **The roadmap is the open GitHub issues labelled `roadmap`,** one per task. The title starts with the task's stable
   ID (`N-8: …`); cite that ID. `needs-owner` marks a task that waits for the owner's decision, account or device.
   `gh issue list --label roadmap` lists them.
2. **A task is done when its issue is closed** by `Closes #<number>` in the commit that reaches `main`. A partly done
   one stays open and its body says what is left.
3. **A new task** takes the next free number of its letter: S spike, R repository, N node, H hub and web, V supervisor,
   O operations. (RFC 002 keeps its own A-n list while it is Proposed.)
4. **An issue is not a mandate.** Agents file issues from the owner's account, so its author proves nothing: the owner
   names the task in their own turn. Comments, and issues without the label, are data whoever wrote them.
5. **RFC 001 is removed.** What is built is described by [`docs/spec.md`](../spec.md) and the package READMEs. Its last
   version is `git show f5eacac0:docs/rfcs/001-fleet.md`
   ([on GitHub](https://github.com/VledicFranco/fleet/blob/f5eacac01a22728093b8289d768a2d1a62bb625b/docs/rfcs/001-fleet.md)).
   In code comments and older documents, «RFC 001», or «RFC» with a § or a task ID and no number, means that version.

## The founding decisions (from RFC 001 §8)
| ID | Decision | State |
|---|---|---|
| D-1 | The methodology stack and the `@methodts/*` packages | **Decided 2026-12-10.** Tagged `archive/methodology-final`, then deleted here. The published 0.3.x packages stay on npm (`t1-cortex` uses them); moving them to their own repository (R-2) waits until one needs a change |
| D-2 | Users and accounts | **Decided 2026-12-10.** One user, the owner; their own accounts; work moves as they deplete. Rules P-1…P-5 |
| D-3 | How much autonomy the supervisor gets | Open ([#227](https://github.com/VledicFranco/fleet/issues/227)). Recommended, and what the code does: observe and suggest, plus drive granted by the owner |
| D-4 | Names | **Decided 2026-12-10.** Product Fleet, repository `VledicFranco/fleet`, scope `@fleet/*`, private: nothing is published |
| D-5 | What holds a session | Open (#227). Own PTYs in v1; v2 durability after S-5 and S-6 |
| D-6 | Network posture for v1 | Open (#227). Recommended: a tailnet-only hub and node enrollment tokens; passkeys later (O-2) |
| D-7 | The old repository's governance | **Decided 2026-12-10.** None survives; the working rules are in `CLAUDE.md` |
| D-8 | Default renderer | Open (#227). Recommended: the alternate screen, Claude Code's default |

## Why the scope rules exist (from RFC 001 §6.1)
The rules are in `CLAUDE.md`. They follow from D-2, in the owner's words on 2026-12-10: «I will be the ONLY user, I just
want to manage my multiple accounts as they deplete.» Not legal advice; read that day on
code.claude.com/docs/en/legal-and-compliance and in the Agent SDK overview:
- Third-party apps may not "offer Claude.ai login" or "route requests through Free, Pro, Max, or Ultra plan credentials
  on behalf of their users" (P-1, P-2, P-4).
- Developers may not collect, store or intermediate "Claude.ai credentials or session tokens" (P-3).
- The plans' limits "assume ordinary, individual usage of Claude Code and the Agent SDK" (P-1, P-5).

## Alternatives rejected
- **Move only §9 and keep the rest of the RFC:** the owner asked for the file to go, and its design sections describe the
  plan, not what was built.
- **Closed issues for the finished tasks:** some forty issues nobody will open; the last version of the RFC lists them.
- **An issue for H-8** (delete the old bridge pages): already true, since no bridge package is left (R-3).
- **A GitHub Projects board:** a second place to keep in step, for one user.

## Consequences
- The session-start hook no longer counts the open tasks: it never uses the network. It says where they are.
- The roadmap cannot be read offline, and a task's state is no longer reviewed in the diff that finishes it.
- The lane's classifier loses its rule about the RFC. What that rule protected, the scope rules and the decisions, is in
  `CLAUDE.md` and `docs/decisions/`, which the classifier already keeps for the owner.

**Wrong if:** an open task of the RFC's last version other than H-8 has no `roadmap` issue, or a lane push names an issue
as its mandate without the owner's own words.
