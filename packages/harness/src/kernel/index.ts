// Harness library · `kernel/`: this sub-component's door (one request as a program and as a promise, resuming one, the
// checks a deployment runs when it composes a system, the run's log and trace, and a harness system as a tool family
// of another agent's loop). A file of another sub-component imports from here and from no other file of this folder
// (G-FCA [doors]); the files of this folder import one another directly. Every line is a re-export. What it is and what
// verifies it: README.md.
export { happened, type RunLog, runLog, type TraceEvent } from './log.ts';
export { machine } from './machine.ts';
export type { Machine, MachineConfig, RunState, Services } from './state.ts';
export { Capabilities, driveProgram, type KernelConfig, pinsOf, type Resume, resumeWith, type RunResult, solve, type SolveDeps, solveProgram, solveWith, systemErrors } from './solve.ts';
export { asToolFamily, renderResult, type SkillTool } from './deploy.ts';
