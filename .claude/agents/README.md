# Fleet agents

Project-scoped Claude Code subagents: specialists the main session consults. **Agents = who, skills (`/auto-*`) =
how, the main session = when and in what combination.**

**Hard rule:** no agent lists `Agent` or `Task` among its tools (`G-AGENT-TOOLING` refuses it). Orchestration stays in
the main session: an agent is consulted, it does not spawn more agents.

| Agent | Lane | Owns |
|---|---|---|
| `fca-architect` | where code goes: components, levels, doors, plugins, the eight parts (advisory) | `G-FCA`, `G-PACKAGE-SHAPE`, `G-PLUGIN`, `G-FILE-SIZE` |
| `reviewer` | the independent adversarial review before main (read-only, runs local checks) | the verdict `/auto-review` asks for |
| `tui-fidelity` | real Claude Code ↔ the classifier ↔ fake-claude stay one picture (builder) | the classifier fixtures, fake-claude's screens |
| `docs-governance` | CLAUDE.md budget, one home per rule, spec in step, ADRs (advisory) | `G-DOCS-SYNC`, `G-AGENT-TOOLING` |

**An agent file links, never restates**: the rule lives in its `.claude/rules/` file or standard. When this roster and
the gate code disagree, the gate code (`tools/gates/`) wins.
