// Harness library · `belief/`: this sub-component's door (the seven certainty labels and their calibration, the
// integrity of a source and its ceiling, evidence and its roots, and the pooling of statements into one belief). A file
// of another sub-component imports from here and from no other file of this folder (G-FCA [doors]); the files of this folder
// import one another directly. Every line is a re-export. What it is and what verifies it: README.md.
export { type Calibration, CERTAINTY, type Certainty, clampProbability, fitCalibration, type Graded, isCertainty, labelFor, PRIOR_CALIBRATION, rankOf } from './certainty.ts';
export { atLeast, type Ceilings, DEFAULT_CEILINGS, defaultTrust, INTEGRITY, type Integrity, isIntegrity, meet, meetAll, type TrustPolicy, trustOf } from './integrity.ts';
export { type Evidence, rootsOf } from './evidence.ts';
export { DEFAULT_POOLING, fitDiscount, logit, pool, type Pooled, type PoolingMode, type PoolingPolicy, sigmoid, type Support } from './pooling.ts';
