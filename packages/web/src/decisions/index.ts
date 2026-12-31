// What waits for the owner, in one shape, answered in one tap (docs/vision.md «Decide»): decide.ts builds the cards
// (pure), Decisions.tsx is the tray that shows them, AskedHere.tsx shows a session's own in its panel.
export { AskedHere, HerAsked, useAsked, type Asked, type Stands } from './AskedHere.tsx';
export { Decisions, type PluginActs } from './Decisions.tsx';
export { calm, wrongWith, type Computer } from './calm.ts';
export { decisions, people, waitingCount, type People } from './decide.ts';
