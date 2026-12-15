// Harness library · `base/`: text as a pattern reads it and as a model reads it. What prints as nothing, and a letter
// of another script that looks like a Latin one, are what a pattern misses and a model does not; these functions take
// them out before a text is matched against a reserved word or shown on one line.

/**
 * What prints as nothing: format characters (zero-width, bidi controls, tags), the grapheme joiner, variation selectors
 * and fillers, the Braille blank among them. One alternative per kind, so a combining mark is matched alone and never
 * read as part of the character before it. The zero-width joiner and the two emoji presentation selectors stay: they
 * make one emoji of several, and a pattern that must see past them says so. Tag characters go too, though a regional
 * flag (🏴 and its tags) is spelled with them: it shows as a black flag, the price of not passing on text a reader cannot see.
 */
const INVISIBLE = /(?!\u200d)\p{Cf}|[\u115f\u1160\u2800\u3164\uffa0]|\u034f|[\u17b4\u17b5]|[\u180b-\u180f]|[\ufe00-\ufe0d]|[\u{e0100}-\u{e01ef}]/gu;

/** A text without what prints as nothing; its line breaks stay. */
export const withoutInvisible = (text: string): string => text.replace(INVISIBLE, '');

/** The first `max` characters of a text, counted as characters and never half of one (an emoji is two UTF-16 units). */
export const clip = (text: string, max: number): string => (text.length <= max ? text : [...text].slice(0, Math.max(0, max)).join(''));

/** A text as one line: nothing that prints as nothing, and every run of spaces, line breaks and control characters as one space. */
export const oneLine = (text: string): string =>
  withoutInvisible(text)
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();

/**
 * Letters, signs and colons of other scripts that look like the ones a reserved word is spelled with (case is folded
 * first). A table of the look-alikes seen, not Unicode's whole confusables list: a spelling outside it is written as the
 * harness's own fact, labelled as such.
 */
const LOOKALIKE: Readonly<Record<string, string>> = {
  'е': 'e',
  'ё': 'e',
  'ҽ': 'e',
  'ᴇ': 'e',
  'ϵ': 'e',
  'ε': 'e',
  'ꓰ': 'e',
  'ꭼ': 'e',
  'ⲉ': 'e',
  '℮': 'e',
  'ƒ': 'f',
  'ϝ': 'f',
  'ꜰ': 'f',
  'ғ': 'f',
  'ꓝ': 'f',
  'с': 'c',
  'ϲ': 'c',
  'ᴄ': 'c',
  'ꓚ': 'c',
  'ꮯ': 'c',
  'ⲥ': 'c',
  'т': 't',
  'ᴛ': 't',
  'τ': 't',
  'ꓔ': 't',
  'ꭲ': 't',
  'ⲧ': 't',
  'ŧ': 't',
  '†': 't',
  '꞉': ':',
  '˸': ':',
  'ː': ':',
};

const LETTER = /[\p{L}\p{N}]/u;
/** What continues a word once it is spelled: a Latin letter or a digit. Any other sign after it (a colon of another script included) ends it. */
const CONTINUES = /[a-z0-9]/;
const BETWEEN = /[\s\p{M}\p{Cc}\u200d]/u;

/**
 * Whether a text begins, to the eye, with this word and then a sign: width and case folded, letters taken apart from
 * their accents and dots (which are skipped), what prints as nothing dropped, look-alike letters read as the Latin ones,
 * anything but letters skipped inside the word, and only a Latin letter or a digit continuing it. «effect:x»,
 * « EFFECT ։x», «effectꓽx» and «e·f·f·e·c·t:x» do; «effects:x», «effective:2026» and «side effect: x» do not.
 */
export const beginsWithWord = (text: string, word: string): boolean => {
  const chars = [...withoutInvisible(text).normalize('NFKD').toLowerCase()].map((c) => LOOKALIKE[c] ?? c);
  let i = 0;
  let k = 0;
  for (; i < chars.length && k < word.length; i++) {
    const c = chars[i] ?? '';
    if (!LETTER.test(c)) continue;
    if (c !== word[k]) return false;
    k += 1;
  }
  if (k < word.length) return false;
  for (; i < chars.length; i++) {
    const c = chars[i] ?? '';
    if (BETWEEN.test(c)) continue;
    return !CONTINUES.test(c);
  }
  return false;
};
