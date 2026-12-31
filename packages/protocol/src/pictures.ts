// The pictures the owner sends a session with a message (ADR-044): how large, how many, how one is named, in what pieces it goes to the
// session's computer, and how a prompt that holds some is read. Its bytes say what it is (media.ts). Zod-free: the page uses it too.

/** One picture, in bytes: Claude Code makes a larger one smaller by itself, and a photo of a phone is under this. */
export const PICTURE_MAX = 10 << 20;
/** How many go with one message. */
export const PICTURES_MAX = 10;
/** What one session's whole pictures may take on its computer: past it the oldest go first. */
export const PICTURES_KEPT_MAX = 200 << 20;
/** For how long at the least one that was typed with no message is kept: a message that waits in a page, or is back in it, may still need it. */
export const PICTURE_UNSENT_MS = 86_400_000;
/** What of a picture one message to its computer holds: small, so that the terminals' output and the link's heartbeat go between two of them. */
export const PICTURE_PIECE = 192 << 10;

/** A picture's name in Fleet: the beginning of its bytes' SHA-256, in hex. The same picture sent twice is one. */
export const PICTURE_ID = /^[0-9a-f]{32}$/;

/** Why a computer takes none: its release is from before them (it says `pictures` in its hello since). The owner reads «image», as Claude Code says it. */
export const PICTURES_OLD_NODE = 'the Fleet on that computer is too old to take images: update it, then send this again';
/** Why bytes are refused that are none. */
export const NO_PICTURE = 'that is no image Fleet can send: only PNG, JPEG, WebP and GIF';
export const PICTURE_TOO_LARGE = `an image can have ${PICTURE_MAX >> 20} MB at the most`;
export const TOO_MANY_PICTURES = `one message can carry ${PICTURES_MAX} images at the most`;

/** A line of a prompt that holds nothing but what Claude Code writes where a picture is, one or more; its number counts on through a conversation. */
const CHIPS = /^[ \t]*(?:\[Image #\d+\][ \t]*)+(?:\n|$)/gm;

/** A prompt a session took, as the owner sent it: how many pictures went with it, and its words without the lines that stand for those. */
export function withoutPictures(prompt: string): { pictures: number; words: string } {
  let pictures = 0;
  const words = prompt.replace(CHIPS, (line) => { pictures += line.split('[Image #').length - 1; return ''; });
  return { pictures, words: pictures ? words.trim() : prompt };
}
/** «1 image», «3 images». */
export const picturesText = (n: number): string => `${n} ${n === 1 ? 'image' : 'images'}`;
