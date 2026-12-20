# ADR-022 · Lysica's conversation starts with a digest the hub builds from its records, and it quotes no words written after outside text was read

- **Status:** Accepted (2026-12-20, by the agent the owner let drive this goal while they slept, in their words «you are authorized to run full autonomous, you fo merges, pushes, deploys, and drive EVERYTHING»; the owner has not read it yet)
- **Date:** 2026-12-20
- **Decided by:** an agent, for task A-17 (#291)

## Context
- A `/clear`, a compaction or a new session empties her conversation. Until now her charter told her to read `memory_facts`
  and nothing told her what waited, what was open or what the owner had just said. The measurements are in
  `docs/spikes/agent-memory.md` (`git show b348ffea:docs/spikes/agent-memory.md`), which recommends a digest the hub sends to her computer.
- Claude Code runs SessionStart hooks on `startup`, `resume`, `clear`, `compact` and `fork`, adds a hook's `additionalContext` to
  the conversation and holds the first prompt until the hook ends. It takes 10,000 characters; past that the conversation gets a
  file's path and the first 2,000 (<https://code.claude.com/docs/en/hooks>, read 2026-12-20). What it added stays in the
  transcript, so a resumed conversation still has it.
- The provenance gate (RFC 002 §2) calls her conversation `untrusted` once she has read a worker, a page or a mail, and `/clear`
  makes it trusted again. A record she wrote while `untrusted` can carry somebody else's instruction: handed back
  after the `/clear`, it would arrive as Fleet's own word in a conversation that has nothing yet to doubt it with.

## Decision
1. **From records, at the moment of the start.** The hub builds the digest (`packages/hub/src/digest/`) from its own tables each time it is asked for.
   Nothing is stored, and no transcript is read (ADR-005).
2. **Her computer asks; the hub does not push.** The node asks when the hook fires (`digest.ask`), only a hub whose `welcome` said it
   answers, waits 1.5 s at most, and starts her without it otherwise.
3. **8,000 characters**, sections in the order she needs them; each says how many records there are and which tool has the rest.
4. **Words need a witness.** The hub keeps, beside the words she writes into a suggestion, a task or a workstream, how far her
   conversation could be trusted then (`integrity`). The digest quotes the owner's words, and hers from `model` up. Of any other
   record, one of an older hub included, it gives the id and the state. Its first lines name the tool that has the words: `fleet_status` for a
   suggestion, `fleet_workstream` for a workstream, `fleet_task_brief` for a task; each counts as reading outside text.
   **A prompt is the owner's only with evidence that they sent it:** Claude Code's hook does not say who did, and a background agent's
   report comes the same way, so the hub matches each prompt she takes against what was sent through it, by credential
   (`packages/hub/src/fleet/prompts.ts`): only a prompt sent through the hub's `/prompt` route has a sender. A prompt nobody sent so is outside
   text, and so is one she sent herself; so is what anybody types in her terminal: keys say neither what they leave in her box nor which screen
   they answer, and the hub keeps none of them (P-3). Nor does it keep the words of a prompt sent to a session at a gate: it may be a login code.
   Of a prompt longer than the 2,000 characters her computer passes on, it also gets the length and the last 200 characters: such a prompt is
   someone's only if it ends, to the character, where what they sent ends.
5. **It counts as a read** (`memory.read`, the least trusted words it quotes), so the gate knows what is in her conversation.
6. **A conversation that still has its context** (`resume`, `fork`) gets one only if a record changed after its last reply.
7. **Claude Code's auto memory is off for her**, so nothing she keeps escapes the rules of Fleet's memory.

## Alternatives rejected
- **The hub pushes the digest and the node keeps the last one** (the spike's recommendation): it saves the wait when the hub is away, but the
  digest can be older than the last record just when it matters (the owner's message a second before a `/clear`), the node needs a
  rule for how old is too old, every change of any record means a message whether or not she starts, and the hub cannot
  record what she was really handed, which the gate needs.
- **In her charter:** the charter outranks what is said to her; records are data. It also changes only when she is restarted.
- **Everything, with a mark «outside text» on the doubtful words:** a mark is one more sentence the same model must obey. Leaving
  the words out needs no obedience, and the id loses nothing.
- **A summary written by a model:** it costs tokens on every start, is nobody's record, and can be steered by what it summarises.
- **Telling the owner's typed words apart by rebuilding her input box from their keys** (built, then removed): the keys do not say what a
  completion, a recalled message or Escape did, nor which screen they answer; four independent reviews each found a medium or worse there
  (completions, login codes, Escape, long words, cut prompts).
- **The whole of a long prompt, or a hash of it, from her computer:** the hub would have to keep all it sent and foresee to the character how
  Claude Code writes it (marks, spaces). Its length and end close what was found (a report behind the owner's long message) with one line of the node changed.

## Consequences
- She reads workers all day, so many of her own records come back without words until she opens them. That is the price of (4).
  It is paid for every tool the gate does not know to be harmless: one that Claude Code adds and she calls in every conversation would hold back
  all she writes, until it is judged and named in `packages/hub/src/rules/supervisor-gate.ts`. `ToolSearch` counts, for it answers with other
  servers' definitions; Fleet's own tools load with her conversation (`alwaysLoad`), so she calls it only for another server's tools, or to
  wait for Fleet's while they still connect as she starts.
- With the hub away she starts as before, without a digest, and has `fleet_digest` once it is back.
- A prompt she is sent at the very start can wait up to 1.5 s.
- **Notes Claude Code's auto memory kept for her before this are no longer loaded** (7). They stay on disk, in her account's folder; Fleet
  neither reads nor moves them. If the owner wants any of it kept, they ask her, before updating, to put what matters in facts (`memory_remember`).
- What the owner said to her before this release is not under «What the owner last said»: the hub of that time labelled every prompt
  as theirs. `memory_search` still finds it, marked `untrusted`. Her conversation, too, counts as `untrusted` until its next fresh start.
- **Words typed in her terminal are nobody's.** They never appear under «What the owner last said», and while such a prompt is in her
  conversation her records come back as «words held back» until the next `/clear`. The page's message box has no such limit, and the hub holds
  none of the owner's keystrokes. **Wrong if:** over a week the owner's `audit.keys`
  on her session outnumber their `audit.prompt` (keys typed in the page's terminal go over `/ws` and are not audited: count with them her
  prompts whose `sentBy` is null and that are no tagged report, message or note from Fleet).
- A long message is the owner's only if Claude Code wrote it no longer than it was sent (a tab turned into spaces makes it nobody's). The hub
  never sees its middle: a prompt with the same beginning, length and end as theirs is taken as theirs; only text that knows their message to
  the character, and goes in instead of it, could be.
- Decision cards (H-9) come in through `CardSource` (`digest/records.ts`), empty until then.
- A suggestion answered, or a step taken, while she was stopped does not bring the digest back by itself: only what is still listed counts as changed.

**Wrong if:** after a `/clear`, her first answer lacks a prompt that waits for the owner or the owner's last message
(`packages/e2e/tests/digest.spec.ts`), or a sentence she wrote after reading a worker comes back quoted in a digest, or one
the owner never sent stands there as theirs (`packages/hub/src/api/digest.test.ts`).
