// Her face and her stickers are chosen by code, never by the model (Credi's rule: creditcomex credi/reply/mood.ts and
// stickers.ts): what she is doing (listening, thinking, commanding), what her last reply says (done, sorry, thanks), the
// hour (a witch hat at night) and how long the owner has been away (sleepy). Pure.
import type { SessionState } from '@fleet/protocol';

export type Mood = 'idle' | 'listening' | 'thinking' | 'happy' | 'proud' | 'surprised' | 'sorry' | 'sleepy' | 'determined' | 'love' | 'celebrate' | 'witch';
export const MOODS: readonly Mood[] = ['idle', 'listening', 'thinking', 'happy', 'proud', 'surprised', 'sorry', 'sleepy', 'determined', 'love', 'celebrate', 'witch'];

/** How long a reply's mood holds before she settles, and how long without the owner before she dozes (Credi: alive.ts). */
export const HOLD_MS = 7000;
export const SLEEP_AFTER_MS = 4 * 60_000;

export interface MoodInput {
  state: SessionState | null;
  recording: boolean;
  speaking: boolean;
  /** She is running one of her fleet tools this turn (commanding workers). */
  commanding: boolean;
  lastReply: string | null;
  lastReplyAt: number | null;
  lastInteractionAt: number;
  now: number;
  hour: number;
}

const has = (re: RegExp, t: string) => re.test(t);
const SORRY = /\b(sorry|failed|fails|error|couldn['’]?t|could not|cannot|can['’]t|broke|lo siento|perd[oó]n|fall[oó]|no pude|no se pudo)\b/i;
const CELEBRATE = /\b(done|finished|shipped|merged|all green|passed|complete[d]?|listo|lista|terminad[oa]|termin[eé]|completad[oa]|hecho)\b/i;
const LOVE = /\b(thank you|thanks|you['’]re welcome|love|gracias|de nada|te quiero|❤️|💜)/i;
const PROUD = /\b(on it|started|launched|spawned|sent (?:them|it|the)|en marcha|empec[eé]|arranqu[eé]|lanc[eé]|a la orden)\b/i;
const SURPRISED = /(\?!|!\?|\bwow\b|\bwhoa\b|\bvaya\b|\bincre[ií]ble\b)/i;
const NEEDS_YOU = /\b(should i|do you want|shall i|which one|can you|quieres que|te parece|cu[aá]l prefieres)\b/i;

/** The mood a reply carries. */
export function replyMood(text: string): Mood {
  if (has(SORRY, text)) return 'sorry';
  if (has(CELEBRATE, text)) return /!|✅|🎉/.test(text) ? 'celebrate' : 'happy';
  if (has(LOVE, text)) return 'love';
  if (has(SURPRISED, text)) return 'surprised';
  if (has(NEEDS_YOU, text)) return 'thinking';
  if (has(PROUD, text)) return 'proud';
  return 'happy';
}

export const isNight = (hour: number): boolean => hour >= 20 || hour < 6;

export function moodFor(i: MoodInput): Mood {
  if (i.recording) return 'listening';
  if (!i.state || i.state === 'exited') return 'sleepy';
  if (i.state === 'awaiting-permission') return 'surprised';
  if (i.state === 'limited') return 'sorry';
  if (i.state === 'busy' || i.state === 'spawning') return i.commanding ? 'determined' : 'thinking';
  const fresh = i.lastReply !== null && i.lastReplyAt !== null && i.now - i.lastReplyAt < HOLD_MS;
  if (i.speaking || fresh) return i.lastReply ? replyMood(i.lastReply) : 'happy';
  if (i.now - i.lastInteractionAt > SLEEP_AFTER_MS) return 'sleepy';
  return isNight(i.hour) ? 'witch' : 'idle';
}

/** The frames she has for a mood, falling back to the closest mood that exists (idle at worst). */
const FALLBACK: Record<Mood, Mood[]> = {
  idle: [], listening: ['idle'], thinking: ['idle'], happy: ['idle'], proud: ['happy', 'idle'], surprised: ['happy', 'idle'],
  sorry: ['idle'], sleepy: ['idle'], determined: ['proud', 'idle'], love: ['happy', 'idle'], celebrate: ['happy', 'idle'], witch: ['idle'],
};
export function pickMood<T>(m: Mood, available: Record<string, T>): Mood | null {
  for (const x of [m, ...FALLBACK[m], 'idle' as Mood]) if (available[x]) return x;
  return null;
}

// ---------------------------------------------------------------- stickers
export interface StickerContext {
  /** The owner's prompt this reply answers. */
  prompt: string;
  reply: string;
  /** Replies since she last sent a sticker (she does not spam them). */
  sinceLast: number;
  hour: number;
  /** Sticker ids that exist in her pack. */
  available: ReadonlySet<string>;
}
export const STICKER_GAP = 3;

/** One sticker for this reply, or null. Only strong readings send one, and never more often than every few replies. */
export function stickerFor(c: StickerContext): string | null {
  if (c.sinceLast < STICKER_GAP) return null;
  const p = c.prompt;
  const r = c.reply;
  const pick = (...ids: string[]) => ids.find((id) => c.available.has(id)) ?? null;
  if (/\b(out of (?:usage|tokens|credit)|ran out|depleted|limit reached|sin uso|se acab[oó])\b/i.test(r)) return pick('out-of-mana');
  if (/\b(switched|handed off|handoff|moved .* account|cambi[eé] de cuenta)\b/i.test(r)) return pick('switching');
  if (/\b(good ?night|buenas noches|a dormir)\b/i.test(p)) return pick('good-night');
  if (/^\s*(hi|hello|hey|hola|buenas|good (?:morning|afternoon|evening)|buenos d[ií]as)\b/i.test(p)) {
    return c.hour >= 5 && c.hour < 12 ? pick('good-morning', 'hello') : pick('hello');
  }
  if (/\b(thank you|thanks|gracias)\b/i.test(p)) return pick('love', 'thanks');
  const mood = replyMood(r);
  if (mood === 'celebrate') return pick('victory', 'done');
  if (mood === 'sorry') return pick('sorry');
  if (mood === 'proud' && /\b(workers?|sessions?|agents?|sesi[oó]n(?:es)?|agentes?)\b/i.test(r)) return pick('on-it', 'commanding');
  return null;
}
