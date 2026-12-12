// Lysica's view (ADR-005): her page (LysicaView), her launcher on every other page (LysicaOrb), and the top bar's
// warning while her drive switch is on (DriveWarning). Inside, in one direction: chat.ts, mood.ts and her.ts (rules)
// and voice.ts (Web Audio) ← Avatar ← Thread, Composer, Gallery ← LysicaView; Orb uses Avatar and her.ts.
export { LysicaView } from './LysicaView.tsx';
export { DriveWarning, LysicaOrb } from './Orb.tsx';
