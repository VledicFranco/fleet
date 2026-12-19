---
paths:
  - "tools/**"
  - ".claude/**"
  - ".github/**"
  - "scripts/**"
---
# Gates, hooks, local CI and the agents' own setup
- Law 1: a gate is fixed at the cause, never relaxed. A new gate or rule comes with self-tests
  (`node tools/gates/run-gates.mjs --selftest`) and its line in the standard it enforces.
- Hooks never prompt, never perform or gate a ⛔ act, write only under `tmp/.cache/`, and have tests
  (`tools/hooks/agent-hooks.test.mjs`, `tools/hooks/hooks.test.mjs`, in throwaway repositories).
- Settings deny, never ask. Skills are `auto-*`; agents never list `Agent` or `Task` among their tools
  (`G-AGENT-TOOLING`).
- These paths are outside the autonomous lane (`tools/ops/autonomy.mjs`): every change here goes to the owner.
- `npm run test:tools` runs the gates' self-tests and every `tools/**/*.test.mjs`.
