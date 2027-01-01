// Lysica's view (ADR-005, ADR-008): the conversation that stands beside the canvas (LysicaView), her face in the canvas's
// middle (LysicaFace), and the warning while her drive switch is on
// (DriveWarning). Inside, in one direction: asked.ts ← acts.ts ← chat.ts, mood.ts and her.ts (rules) and voice.ts (Web Audio) ← talk.ts (her
// one voice, the one microphone), writing.ts (tells the hub that the owner writes to her), useLysica (her session and the hub's status) ← Avatar ← Thread, Composer, Gallery ←
// LysicaView; Face uses Avatar, her.ts and useLysica. Who she is (V-10): Personas (the first step that asks, and the
// dialog that chooses, makes and changes one), over data/persona.ts; usePersonas keeps it read. Rich (Thread) draws a model's
// words with their bold, lists, code and links, and never as HTML: hers, and a worker's. For a worker's conversation on its session's page (session/Chat.tsx) there are
// also what the page has of a session's events (useHistory), where a conversation stands while it is read (reading, scrolls: what a key does to it, and topline: what is at the top of its view) and a tool in words (acts.ts).
export { LysicaView } from './LysicaView.tsx';
export { DriveWarning, LysicaFace } from './Face.tsx';
export { Rich } from './Thread.tsx';
export { actOf, serverTool } from './acts.ts';
export { plainText, PROMPT_CAP, REPLY_CAP } from './chat.ts';
export { Before, useReading } from './reading.tsx';
export { useHistory } from './useHistory.ts';
export { herSession, HISTORY, isLysica, seenReply } from './her.ts';
export { useHerAsked, useLysica, usePersonas } from './useLysica.ts';
export { useWriting } from './writing.ts';
export { ChooseCommander, PersonasDialog } from './Personas.tsx';
