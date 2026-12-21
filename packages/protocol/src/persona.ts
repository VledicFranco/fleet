// The commander's persona as configuration (V-10): what the owner's persona file may hold, and what the persona routes
// answer. Types only: the hub checks the file and the requests (hub/src/lysica/persona.ts). Fleet ships built-in personas
// (Lysica, Aurora), each with its own look; the owner chooses one, or saves their own over one of them, and the file keeps
// their saved personas and their choice. The shape grows by optional fields: a hub ignores a field of a newer release,
// and names it, instead of refusing the file (ADR-016).

/** What a persona may set. Anything absent is the built-in persona's it starts from. */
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

/** A persona the owner saved: its own fields over the built-in persona it starts from (`base`), whose look it wears. */
export interface SavedPersona extends Persona {
  /** Lower-case letters, digits and dashes; never a built-in persona's id. */
  id: string;
  /** The built-in persona it starts from: the fields it leaves out, and its pictures. */
  base: string;
}

/** One persona the owner may choose, every field as she would use it. */
export interface PersonaChoice {
  id: string;
  /** Shipped with Fleet: chosen as is, never changed or removed. */
  builtIn: boolean;
  /** The built-in persona it starts from (itself, for a built-in one). */
  base: string;
  /** Whose pictures she wears: the folder the page loads her art from (`/<look>/`). */
  look: string;
  name: string;
  identity: string;
  style: string;
  voice: string;
  /** What a saved persona sets itself ({} for a built-in one). */
  own: Persona;
}

/** GET /api/lysica/personas, and the answer of every change to them. */
export interface PersonasInfo {
  /** The persona the owner chose, or null: nobody chose yet, and the page asks before anything else. */
  chosen: string | null;
  /** The one in force: the chosen one, else the built-in Lysica (a release never changes anybody's commander). */
  inForce: string;
  /** The built-in personas first, then the owner's in the order they were saved. */
  personas: PersonaChoice[];
  /** What is wrong with the persona file as it is now, or null. */
  problem: string | null;
}

/** GET /api/lysica/persona: the persona in force. */
export interface PersonaInfo {
  /** What the owner's persona in force sets itself ({} for a built-in one, or without a persona file). */
  persona: Persona;
  /** What stands for each field it leaves out: the built-in persona it starts from. */
  builtIn: Required<Persona>;
  /** What is wrong with the persona file as it is now, or null. */
  problem: string | null;
}
