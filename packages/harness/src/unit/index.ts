// Harness library · `unit/`: this sub-component's door (the harness interface and what a run is lent, the combinators
// that make a harness out of harnesses, and a harness driven by a model with its protocol). A file of another
// sub-component imports from here and from no other file of this folder (G-FCA [doors]); the files of this folder import one
// another directly. Every line is a re-export. What it is and what verifies it: README.md.
export { type Ctx, type Delegated, everyHarness, type Harness, harness, type HarnessResult, type HarnessRun, type HarnessSpec, type Proposal, type RunInput, twins } from './harness.ts';
export { attempt, fail, orElse, pass, planned, repeat, routed, seq, stage, when } from './combinators.ts';
export { callable, type Finish, firstJson, type MemoryMode, type OutputMode, protocol, readReply, renderGoal, renderObservation, renderView, type Reply } from './prompt.ts';
export { modelHarness, type ModelHarnessSpec } from './strategies.ts';
