// Lysica's persona as configuration (V-10): what the owner's persona file may set, and what GET /api/lysica/persona
// answers. Types only: the hub checks the file and the request (hub/src/lysica/persona.ts). The shape grows by optional
// fields: a hub ignores a field of a newer release, and names it, instead of refusing the file (ADR-016).

/** Anything absent is the built-in persona's. */
export interface Persona {
  /** The name she goes by. Her session keeps its own name, the one Fleet finds her by. */
  name?: string;
  /** Who she is: the identity layer of her charter. */
  identity?: string;
  /** How she speaks: the style layer of her charter. */
  style?: string;
  /** The Gemini prebuilt voice of her spoken replies. */
  voice?: string;
}

export interface PersonaInfo {
  /** What the owner set, as in force now ({} without a persona file). */
  persona: Persona;
  /** What stands for each field the owner left out. */
  builtIn: Required<Persona>;
  /** What is wrong with the persona file as it is now, or null. */
  problem: string | null;
}
