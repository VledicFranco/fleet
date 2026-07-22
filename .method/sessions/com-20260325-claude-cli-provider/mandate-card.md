# Mandate Card — com-20260325-claude-cli-provider
# Pulsed every 5 minutes. Do not edit manually — recompose if stale.
# PROTOCOL REFERENCE: Read .claude/skills/com/SKILL.md for the full /com protocol.

objective: |
  Implement Claude CLI AgentProvider for @method/pacta. Wraps `claude --print`
  to implement AgentProvider + Resumable. Includes simpleCodeAgent reference agent.

essence:
  purpose: "Runtime making formal methodologies executable by LLM agents"
  invariant: "Theory is source of truth — revise implementation, never theory"
  optimize_for: "Faithfulness > Simplicity"

quality_gates:
  compile: "npm run build exits 0"
  test: "npm test — zero regressions"
  lint: "npx tsc --noEmit — clean"
  scope: "only packages/pacta-provider-claude-cli/src/** modified"
  fca: "no boundary or layer violations"

delivery_rules:
  - "DR-03: Domain packages have zero transport deps"
  - "DR-09: Tests with real fixtures / proper mocks"
  - "DR-14: Unit tests covering core logic paths"

fca_anchors:
  domain: "pacta-provider-claude-cli (new L2 package)"
  layer: "L2 — depends on @method/pacta, no upward deps"
  boundary_rule: "type imports from @method/pacta only"

key_files:
  - "packages/pacta/src/ports/agent-provider.ts — provider interface"
  - "packages/pacta/src/pact.ts — Pact, AgentRequest, AgentResult"
  - "packages/pacta/src/engine/create-agent.ts — createAgent()"

progress:
  phase: "B"
  iteration: "0 of 5"
  completed: []
  remaining: [cli-executor, provider-factory, simple-agent, tests, barrel-exports]
