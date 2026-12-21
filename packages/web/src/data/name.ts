// The name the commander goes by now (V-10; persona.ts keeps it in step with the hub). Fleet's built-in texts and the
// hub's own messages say "Lysica": `named` says them with her name. Her session keeps the name Lysica whatever persona
// commands, so the keeper finds it (ADR-023): `sessionName` shows it by hers, and any other session's name as it is.
let current = 'Lysica';

export function setCommanderName(name: string): void { current = name; }

/** A text that names the commander, said with the name she goes by now (her name is text, never a pattern). */
export const named = (text: string): string => (current === 'Lysica' ? text : text.replace(/\bLysica\b/g, () => current));

/** Whether a session is hers: a supervisor named Lysica (the hub's findLysica picks the newest such one that runs). */
export const isHerSession = (s: { role: string; name: string }): boolean => s.role === 'supervisor' && s.name === 'Lysica';

/** A session's name as the page shows it: hers by the name she goes by now, any other as it is. */
export const sessionName = (s: { role: string; name: string }): string => (isHerSession(s) ? current : s.name);
