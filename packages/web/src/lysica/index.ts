// Lysica's view (ADR-005, ADR-008): the conversation in a panel (LysicaView), the one line to talk to her from the canvas
// with her answer over it (Dock), her face in its middle (LysicaFace), and the warning while her drive switch is on
// (DriveWarning). Inside, in one direction: chat.ts, mood.ts and her.ts (rules) and voice.ts (Web Audio) ← talk.ts (her
// one voice, the one microphone), writing.ts (tells the hub that the owner writes to her), useLysica (her session and the hub's status) ← Avatar ← Thread, Composer, Gallery ←
// LysicaView, Dock; Face uses Avatar, her.ts and useLysica. Who she is (V-10): Personas (the first step that asks, and the
// dialog that chooses, makes and changes one), over data/persona.ts; usePersonas keeps it read. Rich (Thread) draws a model's
// words with their bold, lists, code and links, and never as HTML: hers, and a worker's. For a worker's conversation on its session's page (session/Chat.tsx) there are
// also what the page has of a session's events (useHistory), where a conversation stands while it is read (reading) and a tool in words (chat.ts).
export { LysicaView } from './LysicaView.tsx';
export { Dock } from './Dock.tsx';
export { DriveWarning, LysicaFace } from './Face.tsx';
export { Rich } from './Thread.tsx';
export { actOf, PROMPT_CAP, REPLY_CAP, serverTool } from './chat.ts';
export { Before, useReading } from './reading.tsx';
export { useHistory } from './useHistory.ts';
export { herSession, HISTORY, isLysica } from './her.ts';
export { useLysica, usePersonas } from './useLysica.ts';
export { useWriting } from './writing.ts';
export { ChooseCommander, PersonasDialog } from './Personas.tsx';
