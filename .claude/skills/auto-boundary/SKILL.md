---
name: auto-boundary
description: >
  Five questions before changing one of Fleet's boundaries: node↔hub (protocol messages and RPCs), hub↔browser (REST
  and /ws), supervisor↔hub (the fleet MCP tools and arbitration), node↔claude (screens, hooks, settings, fake-claude).
  Use it before changing a message, a route, a tool, a hook or a screen the other side reads. Trigger:
  "/auto-boundary [protocol | api | supervisor | claude]".
argument-hint: "[protocol | api | supervisor | claude]"
---

# auto-boundary · check the boundary before the code

## The boundaries
| Boundary | The contract | The other side |
|---|---|---|
| `protocol` | `@fleet/protocol` messages and `RpcMethods`, `docs/spec.md` «Node <-> hub» | a node of the previous version still connected; the hub after a restart |
| `api` | REST routes and `/ws` messages, `docs/spec.md` «REST API», «Browser WebSocket» | a browser tab still open on the old UI; the owner's scripts with the owner token |
| `supervisor` | the `fleet_*` tools, the charter, arbitration (`hub/src/rules/arbitration.ts`) | a supervisor session already running with the old tools; the model reading tool text |
| `claude` | what real Claude Code shows and sends: screens, hooks, statusline JSON, `auth status`, `--settings` | real Claude Code (2.1.341 and the next version), fake-claude, `docs/spikes/` evidence |

## The five questions (answer each in the commit body)
1. **What is the shape before and after?** One line each, with the file that holds it.
2. **Who reads it, and what does the old reader do with the new shape?** (An old node, an open browser, a running
   supervisor, a Claude Code version you have not seen.)
3. **Is it breaking?** If yes: who updates the other side, in the same commit; bump `PROTOCOL_VERSION` for the node
   link.
4. **What proves it?** The unit test and the e2e test that cross the boundary (for `claude`, the verbatim fixture and
   fake-claude's twin).
5. **What does it change for the scope rules?** Credentials (P-3), who may act, what the supervisor can do; and update
   its row in [the threat model](../../../docs/standards/threat-model.md), re-reading the threats its «Threats» cell names.
   The threat model is the owner's to change: a change whose row must change goes to the owner, even one the
   autonomous lane would take.

```
Boundary: <protocol | api | supervisor | claude>
Shape before → after: <one line>
Breaking: yes/no: <who updates the other side>
Verified by: <tests, commands>
```
A change that is hard to reverse or debatable needs an ADR too; this skill is the quick check for the common case.
