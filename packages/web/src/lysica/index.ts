// Lysica's view (ADR-005, ADR-008): her page (LysicaView), her card at the head of the fleet page (LysicaCard), her
// launcher on every other page (LysicaOrb), and the top bar's warning while her drive switch is on (DriveWarning). Inside, in one direction: chat.ts, mood.ts and her.ts (rules)
// and voice.ts (Web Audio) ← useLysica (her session and the hub's status) ← Avatar ← Thread, Composer, Gallery ←
// LysicaView; Card and Orb use Avatar, her.ts and useLysica.
export { LysicaView } from './LysicaView.tsx';
export { DriveWarning, LysicaOrb } from './Orb.tsx';
export { LysicaCard, LysicaFace } from './Card.tsx';
export { isLysica } from './her.ts';
export { useLysica } from './useLysica.ts';
