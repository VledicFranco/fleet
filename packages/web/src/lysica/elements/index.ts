// Chat elements: what Lysica shows in a reply beyond words. She writes a fenced block tagged `ui-<kind>` with plain lines in
// it (a verdict, figures, a meter, steps, options side by side, reply buttons, sources, money and more); parse.ts reads it into
// typed data, or leaves it the code block it is, and View.tsx draws that data as elements of the page. Nothing of hers is ever
// markup, and a choice sends only the words it shows. Inside, in one direction: parse.ts ← View.tsx; elements.css is its look.
export { ElementView } from './View.tsx';
export { ELEMENT_KINDS, parseElement, type El } from './parse.ts';
