// What may be told of the website that the sandbox asks about by itself. classify.ts reads its dialog, and this judges what was read. No hook tells of that
// question, and whoever asks chose the name in it. The dialog says that name twice, in a frame and in the option that stops the asking: the card gets it only
// where all of the frame is one name and that option names no other, and never a word that the program did not write itself.

/** What a host's name is made of. Any other sign could be read as one of these (a letter of another alphabet comes as `xn--…`), turn the line round or be a sentence. */
const NAME = /^[A-Za-z0-9._:[\]%-]+$/;
/** What the program's strings have to stand behind the name in that option, where it is for every project (2.1.341; never seen drawn). */
const EVERYWHERE = ' in any project (user settings)';

/** The question as it was read. */
export interface Asks {
  /** All that its frame holds, as one line; «framed»: from its top, which a short screen can lack; «whole»: its lines, if several, are one that the terminal broke. */
  frame: string; framed: boolean; whole: boolean;
  /** The option that stops the asking, if there is one: its lines joined by a space, also where the terminal broke the name; «torn»: something that is no option stands among them. */
  option: string | undefined; torn: boolean;
}

/** `summary`: the website, or that its name cannot be read. `always`: the option in its own words; null: they cannot be read; absent: there is none. */
export function website({ frame, framed, whole, option, torn }: Asks): { summary: string; always?: string | null } {
  const behindHost = whole ? /^Host: *(.+)$/.exec(frame)?.[1] ?? '' : '', name = NAME.test(behindHost) ? behindHost : '';
  const [, lead, what = ''] = /^(.*?\bagain for:? )(.+)$/.exec(option ?? '') ?? [];
  // How many of the option's words are the name, or `*.` and its end: where a narrow terminal broke it, only the name read above says how it goes on.
  const words = what.split(' '), first = (n: number) => words.slice(0, n).join('');
  const isIt = (s: string) => s === name || (s.startsWith('*.') && name.endsWith(s.slice(1)));
  const n = name ? words.findLastIndex((_, i) => isIt(first(i + 1))) + 1 : 0, behind = words.slice(n).map((w) => ` ${w}`).join('');
  // (With the frame there from its top the name has no space in it, so what stands behind it is the program's.)
  if (n && !torn && (framed || !behind || behind === EVERYWHERE)) return { summary: name, always: lead + first(n) + behind };

  // No such option, one that is cut or one that names nothing says nothing against a name whose frame is there from its top.
  const cut = what.endsWith('…') && name.startsWith(first(words.length).slice(0, -1));
  if (name && framed && (!what || cut)) return { summary: name, ...(option ? { always: null } : {}) };

  // Without a name the option speaks alone: where it has one, in one piece, that is not at odds with what there is of the frame.
  const other = what.endsWith(EVERYWHERE) ? what.slice(0, -EVERYWHERE.length) : what, seen = frame.replace(/^\w+: */, '');
  const fits = !seen || (seen.endsWith('…') ? other.startsWith(seen.slice(0, -1)) : framed ? other === seen : other.endsWith(seen));
  const always = !torn && fits && NAME.test(other.replace(/^\*\./, '')) ? option : null;
  return { summary: `a website whose name Fleet cannot read whole on its screen${always ? ` (it offers «${always}»)` : ''}`, ...(option ? { always } : {}) };
}
