// What of a part of the page is in sight, word for word: what the owner reads when they look at it. Runs in the page.

/** A word, and where it stands: the same place is the same word, whatever was scrolled since. */
export interface Seen { at: string; word: string }

/**
 * The words of `part` that are drawn inside the window, not cut by a box that hides, and on top: at the middle of a word the page
 * finds the word's own element (`document.elementsFromPoint`, which knows all three) with nothing drawn over it. What draws
 * nothing, as the button that lies over a whole card, is looked through. A mark that is no letter and no number («·», «→») is no
 * word. An empty field counts by its hint, a choice by what is chosen; what stands written in a field is the owner's own.
 * What is painted counts for nothing: a picture, the live terminal of a session's page. Its preview in the list of everything is text.
 */
export function wordsInSight(part: Element): Seen[] {
  const isWord = (w: string) => /[\p{L}\p{N}]/u.test(w);
  const draws = (e: Element) => {
    const s = getComputedStyle(e), clear = /^rgba\(.*, (0(?:\.\d+)?)\)$/.exec(s.backgroundColor);
    return e.matches('img, canvas, video, svg *') || s.backgroundImage !== 'none' || s.backdropFilter !== 'none' || !clear || Number(clear[1]) >= .5;
  };
  const drawnAt = (e: Element, x: number, y: number) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && document.elementsFromPoint(x, y).find((o) => o === e || draws(o)) === e;
  const onTop = (e: Element, r: DOMRect | undefined) => !!r?.width && !!r.height && drawnAt(e, r.x + r.width / 2, r.y + r.height / 2);
  // Each text of the page has a number for as long as the page is open.
  const w = window as Window & { fleetTexts?: { of: WeakMap<Node, number>; last: number } };
  const texts = w.fleetTexts ??= { of: new WeakMap(), last: 0 };
  const numberOf = (n: Node) => { if (!texts.of.has(n)) texts.of.set(n, ++texts.last); return texts.of.get(n)!; };

  const seen: Seen[] = [];
  const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const text = t.nodeValue!;
    if (!isWord(text)) continue;
    let e = t.parentElement!;
    while (getComputedStyle(e).display === 'contents') e = e.parentElement!; // no box of its own: it stands in the next one that has one
    // What lets the finger through is not found under it, though the eye reads it.
    const was = e.style.pointerEvents;
    e.style.pointerEvents = 'auto';
    for (const m of text.matchAll(/\S+/g)) {
      const at = document.createRange();
      at.setStart(t, m.index); at.setEnd(t, m.index + m[0].length);
      if (isWord(m[0]) && onTop(e, at.getClientRects()[0])) seen.push({ at: `${numberOf(t)}:${m.index}`, word: m[0] });
    }
    e.style.pointerEvents = was;
  }
  // Words that a style sets before an element's own, as the log's on a phone: they begin where the element does.
  for (const e of part.querySelectorAll('*')) {
    const said = /^"(.*)"$/.exec(getComputedStyle(e, '::before').content)?.[1].split(/\s+/).filter(isWord) ?? [];
    if (!said.length) continue;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (drawnAt(e, r.x + parseFloat(s.paddingLeft) + 3, r.y + parseFloat(s.paddingTop) + 8)) said.forEach((word, i) => seen.push({ at: `${numberOf(e)}:${i}`, word }));
  }
  for (const f of part.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')) {
    if (/^(checkbox|radio|hidden)$/.test(f.type) || !onTop(f, f.getBoundingClientRect())) continue;
    const says = f instanceof HTMLSelectElement ? f.selectedOptions[0]?.text ?? '' : f.value ? '' : f.placeholder;
    says.split(/\s+/).filter(isWord).forEach((word, i) => seen.push({ at: `${numberOf(f)}:${i}`, word }));
  }
  return seen;
}
