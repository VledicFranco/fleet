// Harness library · `goal/`: this sub-component's door (a goal and what the kernel stamps on it, the intention it
// serves, and the closed union a run ends with). A file of another sub-component imports from here and from no other
// file of this folder (G-FCA [doors]); the files of this folder import one another directly. Every line is a re-export. What
// it is and what verifies it: README.md.
export { ANSWER, answerSubject, followOn, type Goal, type GoalDraft, goalKey, type GoalSpec, type Intention, openGoal } from './goal.ts';
export { type Awaiting, type Claim, isFailure, type Outcome, passOn, type Reason, REASONS, residual, solved, suspended } from './outcome.ts';
