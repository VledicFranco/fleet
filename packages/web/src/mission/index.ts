// Mission control (ADR-017): the full-screen canvas that is Fleet's page. Inside, in one direction: scene.ts (the hub's
// state as zones of cards) and layout.ts (where they stand), both pure, and moves.ts (which session just changed account)
// ← cards.tsx and Ties.tsx (a session tied to its account) ← Canvas.tsx (React Flow) ← Mission.tsx, with Status.tsx (the
// state of everything, the camera) and Setup.tsx (the first steps).
export { Mission, type Cover, type MissionHandle } from './Mission.tsx';
export type { WordsRoom } from './sheet.ts';
