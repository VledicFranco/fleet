// Harness library · `base/`: this sub-component's door (plain JSON, one stable text per value, digests, and the ids a
// run hands out). A file of another sub-component imports from here and from no other file of this folder (G-FCA [doors]);
// the files of this folder import one another directly. Every line is a re-export. What it is and what verifies it:
// README.md.
export { fingerprint, type Json, jsonCopy, NOT_JSON, sameJson, sha256Hex, stable } from './json.ts';
export { beginsWithWord, clip, oneLine, withoutInvisible } from './text.ts';
export { type EffectId, type EvidenceId, type FactId, type GoalId, type HarnessId, type IdKind, type Ids, ids, isWord } from './ids.ts';
