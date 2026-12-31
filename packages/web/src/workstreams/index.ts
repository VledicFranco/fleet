// The owner's objectives on the page (H-13): what each is for, what is next, what it waits for and who works on it. The hub
// calls them workstreams (A-21); the owner reads «objective». The map draws their cards (mission/), and `ObjectivePanel` is
// the page of one. Read only: the owner changes one by telling Lysica.
export { objectivesOf, type Objective } from './objectives.ts';
export { gistOf, nextText, waitsText } from './words.ts';
export { useWorkstreams } from './useWorkstreams.ts';
export { ObjectivePanel } from './ObjectivePanel.tsx';
