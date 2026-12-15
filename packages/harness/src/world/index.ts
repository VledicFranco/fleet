// Harness library · `world/`: this sub-component's door (facts, artifacts and directives; the operations a harness may
// ask; the event log; what applies operations to it; the world view it projects to; and conditions on a view written as
// data). A file of another sub-component imports from here and from no other file of this folder (G-FCA [doors]); the files
// of this folder import one another directly. Every line is a re-export. What it is and what verifies it: README.md.
export { type Artifact, type Claim, claimKey, type Directive, type Fact, type FactStatus } from './facts.ts';
export { add, artifact, attach, directive, type FactDraft, invalidate, type Op, type Refusal, REFUSALS, supersede } from './ops.ts';
export { type AnyEvent, isWorldEvent, type WorldEvent } from './events.ts';
export { type LogReading, readLog } from './log.ts';
export { type Applied, applyOps, type LabelledOp, type Stamp } from './apply.ts';
export { type Belief, type Candidate, DEFAULT_VIEW_POLICY, project, type ViewPolicy, type WorldView } from './project.ts';
export { allOf, anyOf, BELIEVED_AT, believed, type Check, type CheckRegistry, holds, noConflict } from './checks.ts';
