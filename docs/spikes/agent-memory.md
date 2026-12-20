# Spike: the state of the art in agent memory, measured on Fleet (S-15, for A-17 and A-18)

Evidence, not a spec. Measured on 2026-12-20 on the development machine (Windows 11, 32 threads, Node 26.15,
transformers.js 4.3.2, CPU only) while other builds ran. Web pages were read the same day. The people, prices and
projects in the questions are invented.

## Answer
Fleet's memory already has the right shape (raw episodes, facts replaced and not rewritten, search by words and meaning),
and most 2026 evidence supports it: build A-17 and A-18 on it, not beside it. On 60 labelled questions today's search has
the answer in its first five for 36 of 48 (words alone: 21), it never finds «the last thing I told you», and it returns
something for 7 of 12 questions that have no answer. So A-17 is a digest of at most 8,000 characters that the hub builds
from its records and Claude Code's `SessionStart` hook hands to Lysica, A-18 is today's fact with a real source, a quote
and a domain (who labels what the owner tells Lysica is open), and a graph and a model that rewrites memory stay unbuilt.

## The measurement (AC-2)
[`agent-memory/fixture.json`](agent-memory/fixture.json): 26 facts (3 replaced), 58 prompts and replies in 10 sessions,
four domains and what is general to all, 60 questions (36 English, 24 Spanish). They were written before the first run
and not changed after it. [`agent-memory/recall.mjs`](agent-memory/recall.mjs) loads them in the real `MemoryStore` and
runs the real `search`; the indented rows are variants it imitates, not package code, and it prints more rows than shown.
A hit counts only if it is the right record **and** its text holds the answer. The script sits here because `@fleet/memory`
and `@fleet/embed` are both level 1, so `G-FCA` lets neither import the other.

```
node --import tsx docs/spikes/agent-memory/recall.mjs --model <folder> [--filler 2000]     # --model downloads about 320 MB, once

                                       first  in 5   answered with none  old 1st  other domain
words only (today)                     16/48  21/48    5/12 (9 hits)     2/6     5/60
words and meaning (today, 0.5)         26/48  36/48    7/12 (13 hits)    2/6     5/60
  inside the domain                    26/48  36/48    7/12 (12 hits)    2/6     0/60
  the same, her session unlabelled     18/48  23/48    4/12 (7 hits)     0/6     0/60
floor 0.40, inside the domain          28/48  42/48   11/12 (25 hits)    2/6     0/60
  the same, her session unlabelled     22/48  28/48    9/12 (15 hits)    0/6     0/60
no floor, no words, nearest first      35/48  46/48   12/12 (60 hits)    3/6     42/60
```
- **first, in 5**: the answer is the first hit, or among the first five.
- **answered with none**: questions with no answer in the store that still got hits. The right count is 0.
- **old 1st**: what used to be true ranks above what is true now.
- **other domain**: a record of another life is in the first five. The store has no domain field: each record's
  was written by hand in the fixture, and the script filters the hits afterwards.

| First, and in the first five, by kind | Words only | Words and meaning, today |
|---|---|---|
| same language (23) | 12 and 16 | 15 and 21 |
| asked in the other language (15) | 0 and 0 | 6 and 8 |
| the answer changed (7) | 4 and 5 | 5 and 7 |
| «the last thing I told you» (3) | 0 and 0 | 0 and 0 |

The similarity floor, today's search otherwise unchanged:
```
floor 0.30                             23/48  45/48   12/12 (58 hits)    2/6     38/60
floor 0.35                             23/48  45/48   12/12 (40 hits)    2/6     25/60
floor 0.40                             26/48  42/48   11/12 (30 hits)    2/6     15/60
floor 0.45                             28/48  38/48    8/12 (19 hits)    2/6     7/60
floor 0.50                             26/48  36/48    7/12 (13 hits)    2/6     5/60
floor 0.55                             24/48  33/48    7/12 (11 hits)    2/6     5/60
floor 0.60                             20/48  29/48    5/12 (9 hits)     2/6     5/60
floor 0.65 to 0.75                     16–17  21–22    5/12 (9 hits)     2/6     5/60   (three rows, joined here)

cosine
the right record, same language                lowest 0.35  middle 0.58  highest 0.78
the right record, other language               lowest 0.32  middle 0.51  highest 0.65
the right record, «the last thing I said»      lowest 0.25  middle 0.36  highest 0.38
the best record when there is no answer        lowest 0.36  middle 0.49  highest 0.58
```

What it says:
1. **Meaning earns its place.** 36 against 21 in the first five. ADR-007 would be wrong if it found no more than words on
   the owner's real history; on invented questions it passes.
2. **No floor separates right from wrong.** Right records go down to 0.32 and wrong ones up to 0.58. The local-embedder
   spike, and the comment in `packages/embed/src/model.ts:4`, say 0.5 separates them; that came from a few chosen pairs
   and does not hold here. The floor trades missed answers for noise. Saying «I don't know» is the reader's work.
3. **0.5 is too high.** At 0.40 the first hit is as good (26) and six more answers reach the first five (42). The price:
   11 questions without an answer get hits instead of 7, and 15 get another domain's record instead of 5.
4. **A wall between domains costs nothing only if every row has its domain**: then 36 (42 at floor 0.40) stay, and no foreign
   record. But Lysica runs in a computer's first root (`packages/hub/src/lysica/keep.ts:145`), not in a domain's folder,
   and 18 of the 48 answers are only in her session. With it unlabelled, 36 falls to 23 and 42 to 28.
5. **Size hurt little.** With 2,000 invented episodes more, today's search gives 26 and 35, floor 0.40 gives 26 and 41,
   and one search takes 14 to 18 ms with its vector ready. Those fillers follow templates, so real history will be harder.
6. **Words add little here once the model is awake.** Nearest by meaning alone, with no floor, gives 35 and 46 (33 and 43 at
   2,000 episodes), better than any floor gives first; but it always returns something, and words work while the model sleeps.

One or two questions of difference is noise at this size. The scores were the same in every run; the times were not
(82 rows took 14 to 43 seconds to index), because the machine was busy.

With the model asleep (throwaway probes, ten tries) its first vector took 2.2 to 4.6 s. Six of the ten passed the 3 s limit
(`search.ts`, `embedTimeoutMs`), after which a search answers by words. The owner's prompt to Lysica usually wakes the
model first, because it is itself indexed (`packages/hub/src/memory/feed.ts:60`).

## Designs compared (AC-1)
| Design | What was shown | Fleet today |
|---|---|---|
| **Raw episodes first.** [Useful memories become faulty](https://arxiv.org/abs/2605.12978) (v2, Aug 2026) | Memory rewritten by a model gets better, then worse, and can end below no memory. GPT-5.4 fell from 100% to 54% on 19 puzzles it had solved without it (§4.1; the abstract says it «fails on 54%»). Keeping raw episodes only stayed competitive with the systems that rewrite | Same: episodes are never edited |
| **Extracted facts.** [Mem0](https://arxiv.org/abs/2504.19413) (Apr 2025), its [v3 guide](https://docs.mem0.ai/migration/oss-v2-to-v3) | A model writes facts. v3 only adds: no update, no delete | Lysica or the owner writes a fact; `replaces` closes the old one |
| **Knowledge graph.** [Zep](https://arxiv.org/abs/2501.13956) (Jan 2025), [Graphiti](https://github.com/getzep/graphiti) | Entities and dated relations; needs a graph database and a model API key | Rejected in ADR-007; re-checked below |
| **Core memory in the prompt.** [MemGPT](https://arxiv.org/abs/2310.08560) (2023) | A small part always in context, the rest fetched by tools | The fetching part: `memory_search`. The always-there part is A-17 |
| **Structured handoff.** Anthropic, [long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) (Nov 2025) | «Compaction isn't sufficient»: a progress file and a task list let a fresh session continue. With a newer model a [later post](https://www.anthropic.com/engineering/harness-design-long-running-apps) dropped the resets and kept compaction | Task records exist; nothing hands them over |
| **Better search keys.** [LongMemEval](https://arxiv.org/abs/2410.10813) (v2, Mar 2025) | The best unit to store is a question with its answer. Adding extracted facts to its key gives 9.4% more recall; a date range read from the question, 7 to 11% more on questions about time | Prompt and reply are separate episodes; the key holds session, place and day; `since` exists and Lysica must fill it |

**Claude Code itself** (docs read 2026-12-20):
- A `SessionStart` hook runs on `startup`, `resume`, `clear`, `compact` and `fork`, and its output enters the context, at most
  10,000 characters; past that Claude sees a path and a preview of up to 2,000
  ([hooks](https://code.claude.com/docs/en/hooks)). The docs name this as the way to
  [restore context after compaction](https://code.claude.com/docs/en/hooks-guide#re-inject-context-after-compaction).
- Compaction keeps the system prompt, `CLAUDE.md` and auto memory, and summarises the rest
  ([what survives](https://code.claude.com/docs/en/context-window#what-survives-compaction)). It also runs when a
  conversation over 200,000 tokens, on the one-hour prompt cache, sits idle for about an hour
  ([`idleCompaction`](https://code.claude.com/docs/en/settings-reference#idlecompaction)). Lysica is always awake, so
  it can happen to her unseen.
- **Auto memory is on by default:** Claude writes its own notes under the account's config folder and loads the first
  200 lines or 25 KB at start ([memory](https://code.claude.com/docs/en/memory)). Fleet never sets it (no match for it in
  `packages/`), and a handoff copies only the conversation (`packages/claude/src/transcript.ts:16`).

**Trust the benchmarks little.** An [audit of LoCoMo](https://github.com/dial481/locomo-audit) (Feb 2026, last changed
Nov) found 99 of its 1,540 answers wrong, a judge that accepts 63% of vague wrong answers, and plain full context (92.6%)
beating the memory system it audited (92.3%). It says no published score covers the questions that have no answer. LoCoMo
is about 20,000 tokens, which fits in one prompt ([survey](https://arxiv.org/abs/2602.19320), v2, May 2026).

### ADR-007's two rejections, checked again
**The knowledge graph: the decision stands, its reason changes.** «Small measured gains» was right for Mem0's own test
(66.9 without the graph, 68.4 with it, 72.9 for the whole conversation in the prompt). It is no longer the whole picture. In
[Ground Truth First](https://arxiv.org/abs/2607.21962) (Jul 2026), after nine weeks of history a graph that keeps who
said what scored 90.4% (93.2% with a written summary on top), vector search 74.7%, a summary kept to a fixed size 78.4%,
and the whole history in the prompt 88.9%, not significantly different from the graph. Still no graph, because:
- Its authors credit «provenance surviving representation, not graph topology per se»: raw history with its senders kept
  resisted planted lies as well as the graph did. Fleet keeps the author, the source session and the label on every row.
- It is one study with six invented users, whose authors publish the winning design as a library. Its vector search had
  no word side, as far as the paper says.
- A [study of 12 systems](https://arxiv.org/abs/2606.24775) (Jun 2026) found no design best everywhere, and heavily
  structured ones orders of magnitude slower to build without gains to match. It also found graphs best at updated facts.
- Mem0 took its graph out of the open-source version, yet keeps it always on in its paid platform (v3 guide): weak evidence.
- It needs a model to read every turn, which is the second writer.

**The second unsupervised writer: the rejection is stronger than before.** The rewriting study above measures the
damage, and [MINJA](https://arxiv.org/abs/2503.03704) (v5, Feb 2026) plants false records in an agent's memory only by
asking it things. A-7 is right to only propose. But Lysica may already have such a writer: Claude Code's auto memory, outside
the provenance gate and left behind when she changes account. That comes from the docs and the code, not from her files.

## Recommended for A-17: the digest
**When.** On every `SessionStart` of Lysica's session, whatever its `source`. One code path; on a `resume` it tells her
what moved while she was down.

**How.** The hub builds the text and pushes it to her computer when a record in it changes; the node answers the hook
from memory. Today the relay prints nothing (`packages/claude/relay/hook-relay.mjs`), the node answers `{}` before
it parses the hook (`packages/node/src/hooks/receiver.ts:24`), and a node cannot ask the hub a question
(`packages/protocol/src/messages.ts:21`). It crosses two boundaries, so `/auto-boundary protocol` and `claude` come first.
fake-claude must learn `clear` and `compact`: it sends only `startup` and `resume`.

**What, in this order** (8,000 characters at most, under the 10,000 cap; the first 2,000 hold what matters most):

| Section | From which record | At most |
|---|---|---|
| When it was built, and that these are records | the hub's clock | 200 |
| Waiting for the owner | suggestions `pending`, tasks `suspended`, later the cards of H-9 | 10 of 140 |
| What the owner last said to her | episodes, `prompt` and `principal`, newest first, without the hub's own `continue`, which carries the same label today (`packages/hub/src/memory/episodes.ts:4`) | 6 of 270 |
| Open workstreams: next step, what it waits for | A-21's record, once it exists | 8 of 200 |
| Running tasks: objective, state, where | active tasks (at most 8: `rules/tasks.ts:14`) | 8 of 120 |
| Last decisions | standing facts of kind `decision` | 6 of 200 |
| How the owner wants things | standing facts of kind `preference` and `procedure` | 7 of 140 |

- **Only states, the owner's words and facts at `model` or above.** A worker's reply, or a fact kept as `untrusted`,
  would make a fresh conversation untrusted from its first line. The hub records what it served as `memory.read`, as it
  does for `memory_facts`. Her own last reply is labelled `untrusted` too: add it only on `compact` and `resume`, where
  the conversation already counts what it read.
- **A suggestion's text and a task's objective are Lysica's words**, and neither record (`packages/hub/src/store/`) keeps how
  far she was trusted when she wrote them. Save it; from an untrusted one hand over id and state only, or `/clear` launders it.
- **Statements, not orders.** The hook docs warn that text worded as commands can trigger Claude's injection defences.
- **Structured records, not the last N tokens.** In Ground Truth First, a window of recent turns scored 73.0% and
  chosen, structured context 96.8% at the same size (a model wrote that context; here rules pick the records).
- It replaces the charter's «read `memory_facts` at the start», which can return 100 facts of 600 characters.

**For AC-2,** let `memory_search` take an empty query and answer with the newest rows. «What did I just tell you?» holds
no word to look for, and today's search found it 0 times in 3.

**Wrong if:** after `/clear` in an e2e test, Lysica's first request lacks a pending card or the owner's last prompt; or
the digest passes 10,000 characters; or a conversation that has read only the digest is `untrusted` to the gate; or a
suggestion she wrote while untrusted comes back in words; or in two weeks the owner repeats what it should hold.

## Recommended for A-18: the note
**A note is today's fact with one field made real and three added,** not a new store:

| Field | Today | Change |
|---|---|---|
| text (600), subject, kind, author, integrity, dates, `replaces` | there | keep; lengthen the text only when real notes are refused as `too_long` |
| `source` | `page` or `lysica`, fixed by the route (`packages/hub/src/api/memory.ts:76`), and not in a hit | what kind (owner, task, workstream, research) and its id or address |
| `quote` | none | the words it rests on, up to 300 characters. Episodes are deleted after 180 days, so an id alone stops leading anywhere |
| `domain` | none | set by the hub, `default` until domains exist |
| `general` | none | yes or no, and only the owner's credential sets it |

**A hit carries its source in its text:** «(the owner, 16 October)», «(example.com, read 3 December)». In Ground Truth
First a label such as «unconfirmed» did not stop a claim from being repeated as true; keeping who claimed it did.

**Superseding.** Keep `replaces`: the old note is closed and kept. Two additions:
1. When she saves a note, the answer lists the three nearest standing notes of that domain, so she sees what it
   contradicts and chooses. No model in the hub decides.
2. A hit on a note that replaced another says so in its text: «only on Wednesdays (until 16 October: Tuesdays and
   Thursdays)». There, history in the sentence beat dated versions shown side by side (79 against 72 of 81).

Old *episodes* stay, and 2 times in 6 one ranked above the new answer. The new one was always in the first five, so the
charter needs one line: the newest dated statement wins. A note of the owner's stays the owner's to replace (409 today).

**The wall, before domains exist:**
- Store `domain` on facts **and** episodes now, as `default`. Without it on episodes the wall leaks through them.
- The hub fills it from the session (A-14 AC-3) or the task, never from the text. Lysica names it only for a note that
  comes from neither, and an unknown name is refused.
- **Not settled: who labels what the owner tells her.** Her session has no domain, and those rows hold the answers (point 4
  above). Until that is decided, return them to Lysica only, marked as having no domain, and never to a worker.
- Search filters in SQL, before ranking: that domain, plus `general`. Once a second domain exists, a search without one
  is refused. The same rule serves A-5's workers.
- When domains arrive, rows in `default` are visible from no other domain until sorted: by the folder their session ran
  in, and the rest on one card for the owner.

**Wrong if:** a search inside one domain returns a row of another that is not `general`; or a hit cannot say where it
came from; or the owner is asked to sort more than one card of old notes.

## Recommended for the search both stand on
- **Lower the model's floor from 0.50 to 0.40** (`packages/embed/src/model.ts`; `FLEET_MEMORY_MIN_SIMILARITY=0.4` tries it
  today), together with the domain wall, which takes back the foreign records it lets in. **Wrong if:** on 50 of the
  owner's real questions, 0.40 finds no more answers in the first five than 0.50.
- **Tell Lysica that a hit is not an answer:** when none of them says it, she says she does not know. No floor does this
  for her. **Wrong if:** she still answers the 12 questions that have no answer.
- **Turn Claude Code's auto memory off for Lysica only** (`autoMemoryEnabled: false` in the settings Fleet writes), in
  the same change as A-17. Workers keep it: it belongs to one project. **Wrong if:** `/memory` in her session shows no
  notes after weeks of use; then it changes nothing.

## Not to build
| Not this | Why | Look again when |
|---|---|---|
| A knowledge graph | above | real questions that need two linked records fail more than one time in five |
| A model that extracts, merges or rewrites notes by itself | above | never unasked; A-7 proposes and the owner or Lysica accepts |
| A vector database or `sqlite-vec` | a search over 2,000 rows takes 14 to 18 ms | a search passes 200 ms |
| A digest from the transcript or from Claude Code's compaction summary | AC-3 and ADR-005; the summary is a model's retelling of untrusted text | AC-3 changes |
| Scores for importance, decay or confidence | nothing here needed them (opinion) | right notes are found but buried |

## Not checked:
- The owner's real history and questions. One author, who had read the search code, wrote the fixture: use it to compare
  settings, not to promise a recall.
- What Lysica does with these hits. No Claude session was started, so wrong answers here are wrong *hits*.
- `SessionStart` output after `clear` and `compact` on a real session: read in the docs, not seen.
- Whether Lysica's auto memory holds anything. Her files are off limits here.
- Questions that join two records; questions about dates beyond «changed»; text longer than one reply.
- How often a prompt passes 2,000 characters or a reply 4,000: the node cuts them there
  (`packages/node/src/session/signals.ts:40` and `:58`) and the rest never reaches memory.
- The embedder inside the hub's container, and any other model. The digest's size in Claude's tokens.
- A prompt and its reply stored as one episode, as LongMemEval suggests.
- The papers' own numbers: read, not reproduced. Letta's result for plain files and text search: its page did not load.
