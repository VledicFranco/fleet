// What she asks stands over the conversation, and under the canvas her conversation scrolls as one (pane.css): each question that comes, goes or gives its place
// to the next moves all that is under it. Who writes to her, or speaks, keeps the line in sight with its buttons, who writes elsewhere in her conversation (her
// studio, how workers are managed behind her own tab) that field; who reads on under what she asks keeps the conversation where it is; else the next question
// begins where the one before it was read (UX.md rule 10). Beside the canvas it scrolls as one only where a long card leaves her line no room.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { onlyBrought, takesLetters } from '../kit/index.ts';

/** Where the owner writes, or she hears them: the line to her as a whole, or another field of her conversation (her studio's, how workers are managed) with the button beside it. A button or a switch that was tapped keeps the focus, and is no writing; nor is an empty line that has the keys because her address was gone to. */
function writesAt(talk: HTMLElement): Element | null {
  const at = document.activeElement, line = talk.querySelector('.lys-composer');
  if (takesLetters(at) && !onlyBrought(at) && talk.closest('.lys')!.contains(at)) return line?.contains(at) ? line : (at as HTMLInputElement).form ?? at;
  return talk.querySelector('.hearing, .lys-mic.busy') ? line : null;
}

/** Her conversation, which is what scrolls (lysica.css, `.lys`): how far down it is and can go (`at`, `end`), how far that is beyond the end of what she asks there (`past`), and whether not one answer to it is whole in sight any more (`reads`). */
function measured(talk: HTMLElement) {
  const page = talk.closest<HTMLElement>('.lys')!, here = page.querySelector('.asked-here');
  const top = page.getBoundingClientRect().top, end = page.scrollHeight - page.clientHeight, at = Math.min(page.scrollTop, end), foot = here ? here.getBoundingClientRect().bottom : top;
  const answer = here && [...here.querySelectorAll('.btn')].at(-1);
  return { page, here, at, end, past: top - foot, reads: !!here && Math.min(foot, answer?.getBoundingClientRect().top ?? foot) < top };
}

/** `talk`: what is under it. `keys`: what stands there (`AskedHere`), which tells what comes back of each answer the owner gives there (`OnAnswer`). */
export function useInSight(talk: RefObject<HTMLElement>, keys: string): (key: string, given: boolean) => void {
  /**
   * As her page was. `end`: as it last scrolled. `reads`: as the owner left it, wherever the browser put it since. `answered`: they gave the question in front an
   * answer that counts, or may yet, and did not scroll on since. A tap that was held, an answer that was refused and one to the rule behind it are none.
   */
  const before = useRef({ keys: '', at: NaN, end: NaN, past: 0, reads: false, answered: false });
  useEffect(() => {
    const { page } = measured(talk.current!);
    const scrolled = () => {
      const was = before.current, { at, end, past, reads } = measured(talk.current!);
      // With a shorter question, or fewer lines of her own state under the conversation, the page is shorter and the browser cuts it: up, to its end. The owner did not do that.
      // (One who scrolls up in that very moment and ends exactly there is taken for it: they read on.)
      const own = at !== was.at && !(at < was.at && at >= end - 1);
      // Where the page is as long as it was, that is sure. Else the browser may have put it back to where it cut it, and the answer still brings them to the next question.
      // (A finger scrolls in many steps. One who goes on in a single one, by a key, as the page changes after their answer is brought to it too.)
      before.current = { ...was, at, end, past, reads: own ? reads : was.reads, answered: was.answered && !(own && end === was.end) };
    };
    page.addEventListener('scroll', scrolled, { passive: true });
    return () => page.removeEventListener('scroll', scrolled);
  }, []);
  useLayoutEffect(() => {
    const was = before.current, { page, here, past } = measured(talk.current!), [first, last] = [keys, was.keys].map((k) => k.split('\n')[0]);
    if (keys === was.keys) return;
    const line = writesAt(talk.current!), reads = !line && last !== '' && was.reads && !was.answered;
    if (line) line.scrollIntoView({ block: 'nearest' });
    else if (reads && here) page.scrollTop += was.past - past;
    else if (here && last && first !== last) here.children[0].scrollIntoView({ block: 'start' });
    const now = measured(talk.current!);
    before.current = { ...was, keys, at: now.at, past: now.past, reads: reads || now.reads, answered: was.answered && first === last };
  }, [keys]);
  return (key, given) => { if (key === before.current.keys.split('\n')[0]) before.current.answered = given; };
}
