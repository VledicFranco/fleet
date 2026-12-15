// Harness library · `evals/`: this sub-component's door, and the library's second one (a model that says what a test
// wrote, the metrics, the building blocks' simulations, an experiment over cases and arms, and its report). Only tests
// and scripts on a developer's machine open it: nothing that serves a request loads what plays and grades. Every line
// is a re-export. What it is and what verifies it: README.md.
export { replies, type ScriptedModel, scriptedModel, shownTo } from './scripted.ts';
export { auroc, brier, ece, mean, pairedSign, quantile, type Scored, seeded, wilson } from './metrics.ts';
export { simulateAll, simulateCalibration, simulatePoisoning, simulatePooling, simulateRetraction, simulateRouting, type Table } from './simulate.ts';
export { type Arm, type ArmSummary, compare, type EvalCase, type Experiment, experimentProgram, type Played, type Row, runExperiment, summarize, type Verdict } from './runner.ts';
export { markdownTable, renderByDomain, renderFailures, renderSummary, renderTable } from './report.ts';
