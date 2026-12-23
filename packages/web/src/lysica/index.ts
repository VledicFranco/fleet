// Lysica's view (ADR-005, ADR-008): the conversation in a panel (LysicaView), the one line to talk to her from the canvas
// with her answer over it (Dock), her face in its middle (LysicaFace), and the warning while her drive switch is on
// (DriveWarning). Inside, in one direction: chat.ts, mood.ts and her.ts (rules) and voice.ts (Web Audio) ← talk.ts (her
// one voice, the one microphone), writing.ts (tells the hub that the owner writes to her), useLysica (her session and the hub's status) ← Avatar ← Thread, Composer, Gallery ←
// LysicaView, Dock; Face uses Avatar, her.ts and useLysica. Who she is (V-10): Personas (the first step that asks, and the
// dialog that chooses, makes and changes one), over data/persona.ts; usePersonas keeps it read.
export { LysicaView } from './LysicaView.tsx';
export { Dock } from './Dock.tsx';
export { DriveWarning, LysicaFace } from './Face.tsx';
export { herSession, isLysica } from './her.ts';
export { useLysica, usePersonas } from './useLysica.ts';
export { useWriting } from './writing.ts';
export { ChooseCommander, PersonasDialog } from './Personas.tsx';
