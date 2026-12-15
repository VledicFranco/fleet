// Harness library · `policy/`: this sub-component's door (the policy a deployment declares, and the two decisions code
// takes from it: where a goal goes and what happens to a proposed change). A file of another sub-component imports from
// here and from no other file of this folder (G-FCA [doors]); the files of this folder import one another directly. Every
// line is a re-export. What it is and what verifies it: README.md.
export { DEFAULT_EFFECTS, type EffectRule, type EffectRules, mayHandTo, OPEN, type Policy, type Rank, policy, PROPOSE_ONLY, PROPOSE_UNTAINTED, START, type Transitions } from './policy.ts';
export { type Candidate, decideEffect, type EffectVerdict, type Rejection, REJECTIONS, route, type RouteInput, type Routing } from './decide.ts';
