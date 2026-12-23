// The permission a session asks for, in the one place its own panel and Lysica's have for it. The tray's rule holds there too
// (UX.md rule 2): an answered question stays a moment, dimmed and off, and what comes next waits for that.
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { answer, ui, whyNotAnswered } from '../data/index.ts';
import { AskedFor } from './asked.tsx';
import { askedClass, askedText, isSite, lastingText, toolNamed } from './attention.ts';
import { SETTLE_MS, useSteady } from './moved.ts';
import { useLost } from './route.ts';

export interface Question {
  /** Another key, another question: what is drawn for one is never scrolled to where the last one was left. */
  key: string;
  /** The tool its heading names (toolNamed), and what a yes allows in the panel's words (askedText), drawn as it always is (AskedFor), with how it is set (`className`). */
  asked: { tool: string | null; className: string; summary: ReactNode; /** What the yes that stops the asking allows: beside its button, and never part of what is cut or counted. */ lasting: string | null } | null;
  /** Answered, or over by itself: drawn as it was. */
  gone: boolean;
  /** What the button of one answer needs (AnswerButton). */
  press(choice: 1 | 2 | 3): { answers: string; disabled: boolean; onClick: () => void };
}

/** Other words, or the same asked again, are another question. */
const keyOf = (s: SessionInfo): string => `${s.id} ${s.stateAt ?? s.createdAt} ${JSON.stringify(s.pendingPermission ?? null)}`;

/** `s`: the session while it asks and can be answered, else null. */
export function useQuestion(s: SessionInfo | null): Question | null {
  const row = useSteady(s === null ? [] : [s], keyOf, 1)[0];
  const [said, setSaid] = useState<string | null>(null);
  // As in the tray: what is shown is old, and an answer to it would not arrive.
  const lost = useLost() !== null;
  /** The question that stands here to be answered now; null once it is over, or off the screen. */
  const stands = useRef<string | null>(null), now = row && !row.gone ? row.key : null;
  useEffect(() => { stands.current = now; return () => { stands.current = null; }; }, [now]);
  if (!row) return null;
  const gone = row.gone || said === row.key, asked = row.item.pendingPermission, text = asked ? askedText(asked) : '';
  const say = async (choice: 1 | 2 | 3) => {
    if (gone) return;
    const { key } = row;
    setSaid(key);
    // Why it was not taken is said as the tray says it: beside a long question it would be out of sight.
    try { await answer(row.item, choice); await new Promise((r) => setTimeout(r, SETTLE_MS)); } catch (e) {
      const why = await whyNotAnswered(e, () => stands.current === key);
      if (why !== null) ui.toast('err', 'Your answer did not go through', why);
    }
    setSaid((x) => (x === key ? null : x));
  };
  return {
    key: row.key, gone, asked: asked ? { tool: toolNamed(asked), className: askedClass(asked, text), summary: asked.summary && createElement(AskedFor, { key: row.key, text, whole: isSite(asked) }), lasting: lastingText(asked) } : null,
    press: (choice) => ({ answers: row.key, disabled: gone || lost, onClick: () => void say(choice) }),
  };
}
