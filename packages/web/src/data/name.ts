// The name the commander goes by now (V-10; persona.ts keeps it in step with the hub). Fleet's built-in texts and the
// hub's own messages say "Lysica": `named` says them with her name.
let current = 'Lysica';

export function setCommanderName(name: string): void { current = name; }

/** A text that names the commander, said with the name she goes by now (her name is text, never a pattern). */
export const named = (text: string): string => (current === 'Lysica' ? text : text.replace(/\bLysica\b/g, () => current));
