# ADR-026 · The owner accepts eleven known risks of Fleet as it stands, each until the task that closes it ships

- **Status:** Accepted (2026-12-22, by the owner, «yes to all», to a list that asked «Accept the threat model's 11 known risks and file its tasks»)
- **Date:** 2026-12-22
- **Decided by:** the owner. An agent wrote this record from that yes, for task O-1 (#222). The yes does not say that the
  owner read the threat model or this text.

## Context
- [The threat model](../standards/threat-model.md) listed eleven cases that no earlier decision accepts. Nothing in Fleet
  stops ten of them. The eleventh, T-19 (b), was listed from the code before `5a305c5f`, which closes most of it. The list
  asked one yes for all: each accepted until its task ships, or O-1 waits for that task.
- The tasks were filed with the same yes. The threat model names, for each case, the code it rests on.
- Most of the eleven come from reading the code, not from an attack that was run.

## Decision
Fleet runs with each of these until the task named with it ships. A number is one case of the threat model.
1. **T-2 (b), any node speaks for another computer's sessions:** it reports or removes them, moves one onto itself, sends
   their events, or says hello as another node. Until O-17 (sessions and events), O-2 (the hello) and A-22 (Lysica's token).
2. **T-4 (b), on a bare install every session runs as the owner's user:** it reads Fleet's tokens and the vault's key, and
   writes Fleet's releases and the checkout they come from. Until N-10; what O-16 closes sooner, sooner.
3. **T-4 (c), another local user of the hub's computer becomes the owner through its port.** ADR-013 names the owner's
   devices and the processes on them, not such a user. Until O-2.
4. **T-4 (e), another local user reads what Fleet leaves without a private file mode** on Linux and macOS, and forges
   hook events. Until O-16.
5. Closed by H-20 (2026-12-31): T-19 (b), a worker's output, answered by the page's terminal, counted as the owner typing
   and kept Lysica out of that session. The page no longer sends such an answer, but for one whose bytes are also a key's;
   what xterm still sends by itself counts as no typing (since `5a305c5f`), and tests hold both, the first in a real page.
6. **T-20 (b), the seven findings of review round 11** (body of commit `daa184f4`): ways a yes reaches a call other than
   the one the owner saw. Until N-11.
7. **T-26 (b), the event log keeps prompts and replies unredacted,** a pasted key included. Until O-16.
8. **T-27 (b), a node takes whatever answers at its hub's address for the owner's hub:** it hands over its tokens and runs
   what it is told. Until O-2.
9. **T-29 (b), on a bare install every session reads the owner's other credentials on that computer:** SSH keys, `gh`,
   cloud and git logins. Until N-10.
10. **T-32 (b), a flood of events pushes the audit's oldest entries out.** Until O-16.
11. **T-33 (b), a session steered by what it reads sends away a credential it was given or can read.** Until W-8, and N-10
    for what it was never given.

## Alternatives rejected
- **Fix them all before the threat model reaches `main`:** eight tasks, N-10 and O-2 large, while the document they start
  from stays unread.
- **Read ADR-010's «grants are the owner's control» and ADR-013 as covering cases 3 and 11:** neither names them, and
  whether their words reach that far was the owner's to say.

## Consequences
- Fleet's users are the owner alone (P-1), so what cases 2, 3, 4 and 9 cost depends on who else uses, and what else runs
  on, the owner's computers. A computer shared with someone else makes 3 and 4 worse.
- No outside login and no act that moves money rests on this record: those wait for the threat model's conditions (TM-1 to
  TM-13), whatever is accepted here.
- It covers these eleven cases and no other. A new risk that nothing stops needs a decision of its own.
- When a task named here ships, its case leaves this record: the threat model then cites the code and the test that close
  it.

**Wrong if:** the threat model cites this record for a case not in the list above, or still cites a number after every task
named with it has closed.
