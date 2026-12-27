# `web/src/measure/` · how long the owner looks at Fleet

Tells the hub when one of Fleet's pages is looked at, and shows the week's numbers on the canvas (roadmap H-12). A sub-component of
[`@fleet/web`](../../README.md); how the hub counts is [`hub/src/measure`](../../../hub/src/measure/README.md).

## Interface
[`index.ts`](index.ts): `measure()` listens until the function it returns is called (`app/App.tsx` starts it with the page), and
`Week` is the line at the foot of the canvas (`mission/Mission.tsx`).

## Boundary
Only that a hand was on the page is heard, never which key or where. What goes to the hub is a route's name, two times and the
time zone.

## Ports
The hub through `data/measure.ts`; which cards and questions are open, a folder's trust too, from the page's state (`useFleet`); the browser's visibility, input and address; `localStorage` (`fleet.looked.*`); the clock.

## Domain
- **Looked at** (`look.ts`): visible, and touched in the last three minutes: a pointer that moves or presses, a wheel, a key. A
  scroll alone does not count, for a page scrolls by itself. So what is read before the first touch is not counted.
- **Not lost** (`unsent.ts`): what the hub has not taken stays in the browser and is sent every 15 s, and as the page is left;
  the next page to open sends what a closed one left. Sent twice counts once, so no page waits for another. A kept
  stretch the hub would not read is left out, as it would take the rest of its report along. A report's 401 asks for no new cookie: in a browser that
  keeps none that would be a login every 15 s.
- **The line** (`words.ts`, `Week.tsx`): this week's number first, last week's in brackets. Read again every minute, as the owner comes back, and as a card or a question of Claude Code's, a folder's trust too, comes or is answered. On a canvas no wider than a phone's (a phone, or a window that the conversation with Lysica leaves that little of: `app/split.ts`, `narrow`) it says what a phone's says and has the canvas's whole width. Where it is still too long for one line (wide letters, a canvas a little wider than that) it fits itself, as it is drawn and as the window or the conversation's width changes: the words a phone leaves out go, then «last», then its letters are up to 40% smaller.

## Inside
`look.ts`, `words.ts` (pure) and `unsent.ts` ← `measure.ts` (the browser's events) and `Week.tsx`, with `measure.css`.

## Verification
[`measure.test.ts`](measure.test.ts) on a page without a browser; `packages/e2e/tests/measure.spec.ts` in a real one.

## Observability
None: a report that fails is kept and sent again.

## Documentation
This file, and [`UX.md`](../../UX.md) rule 14 for where the line stands.
