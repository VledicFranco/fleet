// A worker's conversation, as its session's page opens (UX.md, «A session's page is a conversation»): what it was told on the right, what Claude answered on the left, and between
// them what it did, folded, one row for the steps that came one after another, and what Claude says between two of them, or writes just now (ADR-043). Its words are only text to the page (Rich): no HTML of theirs reaches it, and a link says its host.
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { asksToChoose, picturesText, WORDS_LIVE } from '@fleet/protocol/browser';
import { useOnItsWay, words } from '../data/index.ts';
import { asksItsFolder, choosing, Icon, reportedText, useFleet, useLost, usePageShown, whenText } from '../kit/index.ts';
import { Before, HISTORY, plainText, PROMPT_CAP, REPLY_CAP, Rich, useHistory, useReading } from '../lysica/index.ts';
import { QUESTION, reused, stepText, turnsFrom, withWhole, type Step, type Steps as Run, type Turn } from './turns.ts';

export interface Talk { turns: Turn[]; load: ReturnType<typeof useHistory>['shown']['load']; /** Something was said before the first of these. */ more: boolean; again: () => void; /** The link to the hub was cut, and what came meanwhile is not all here yet. */ behind?: boolean }

/** What the page has of its conversation while that is on show (`on`). */
export function useTalk(s: SessionInfo, on: boolean): Talk {
  const { shown, live, again, behind } = useHistory(on ? s.id : null);
  const now = useSyncExternalStore(words.subscribe, () => words.of(s.id));
  const made = useMemo(() => turnsFrom([...shown.events, ...shown.came, ...live], s.cwd, now), [shown.events, shown.came, live, s.cwd, now]);
  const had = useRef<Turn[]>([]), turns = useMemo(() => reused(had.current, withWhole(made, s, now)), [made, s.lastPrompt, s.lastMessage]);
  had.current = turns;
  return { turns, load: shown.load, more: shown.events.length >= HISTORY, again, behind };
}

/** Its terminal alone can answer what it asks: a menu, another folder, a setup screen, a question with answers of its own. */
export const asksInTerminal = (s: SessionInfo): boolean => atItsGate(s) || choosing(s);
const atItsGate = (s: SessionInfo): boolean => s.state === 'gate' && !asksItsFolder(s);

const count = (n: number, what: string) => (n ? ` · ${n} ${what}` : '');
/** What is known of a step beside what it was. `now`: Claude is still at this run of them. */
function known(s: Step, now: boolean): string | null {
  if (s.state === 'failed') return 'failed';
  if (s.state === 'denied') return asksToChoose(s) ? 'dismissed' : 'not allowed';
  if (s.state === 'over') return null;
  if (s.state === 'maybe') return 'may have ended';
  const asked = s.asked && !asksToChoose(s);
  if (now) return asked ? 'asked for permission' : 'under way';
  return asked ? 'asked for permission; nothing says that it ran' : 'nothing says that it ended';
}

const each = (all: readonly string[]) => [...new Set(all)].join(', ');
function Steps({ t, now }: { t: Run; now: boolean }) {
  const { steps, failed, before } = t, of = (state: Step['state']) => steps.filter((s) => s.state === state);
  const no = of('denied').map((s) => s.label), dismissed = [...no, ...t.denied].filter((x) => x === QUESTION).length, denied = t.denied.filter((x) => x !== QUESTION);
  const bad = of('failed').length + failed.length, maybe = of('maybe');
  const oneOf = t.wide ? 'One of these, or of the steps above,' : 'One of these';
  const old = before.length ? <span className="chat-bad">{steps.length ? ' · ' : ''}{before.length} from before failed</span> : null;
  return (
    <details className="chat-steps" data-testid="chat-steps">
      <summary><Icon name="chevron" size={14} /><span className="min0">{steps.length > 0 && <>{steps.length} step{steps.length === 1 ? '' : 's'}<span className="chat-bad">{count(bad, 'failed')}</span>{count(no.length + t.denied.length - dismissed, 'not allowed')}{count(dismissed, 'dismissed')}</>}{old}</span></summary>
      <ul>
        {steps.map((s) => { const says = known(s, now); return <li key={s.id}>{stepText(s)}{s.detail && <> <code>{s.detail}</code></>}{says && <span className={s.state === 'failed' ? 'chat-bad' : 'muted'}> · {says}</span>}</li>; })}
        {maybe.length > 0 && <li className="muted">Nothing says which of these ended: {each(maybe.map((s) => s.label))}.</li>}
        {failed.map((label, i) => <li key={`f${i}`} className="chat-bad">{oneOf} failed: {label}. Which one, nothing says.</li>)}
        {denied.map((label, i) => <li key={`d${i}`}>{oneOf} was not allowed: {label}. Which one, nothing says.</li>)}
        {before.map((label, i) => <li key={`b${i}`} className="chat-bad">A step from before {steps.length ? 'these' : 'this'} failed: {label}.</li>)}
      </ul>
    </details>
  );
}

/** What works in the background reported, and Claude Code began a turn with it: a row as the steps' is, and its words as they came, which are whoever's wrote them. */
const Report = ({ t }: { t: Extract<Turn, { kind: 'report' }> }) => (
  <details className="chat-steps" data-testid="chat-report">
    <summary><Icon name="chevron" size={14} /><span className="min0">{reportedText(t)}</span></summary>
    <ul><li><code>{t.text}</code>{t.cut && <Cut of="what was reported" cap={PROMPT_CAP} />}</li></ul>
  </details>
);

const Said = ({ at }: { at: string }) => <div className="chat-said"><time title={new Date(at).toLocaleString()}>{whenText(at)}</time></div>;
/** An event keeps so much of what Claude says; the page has more of what it saw being written. */
const capOf = (text: string): number => (text.length > REPLY_CAP ? WORDS_LIVE : REPLY_CAP);
const cutText = (of: string, cap: number): string => `… it goes on. Fleet keeps the first ${cap.toLocaleString('en')} characters of ${of}.`;
const Cut = ({ of, cap }: { of: string; cap: number }) => <p className="muted small" data-testid="chat-cut">{cutText(of, cap)}</p>;

type Spoken = Extract<Turn, { kind: 'says' | 'answer' }>;
const isWritten = (t: Turn): boolean => t.kind === 'says' && t.live === true && !t.stopped;
/** What is not whole of what Claude said, each in one sentence under it. */
function notesOf(t: Spoken): Array<{ id: string; text: string }> {
  if (t.kind === 'answer') return t.cut ? [{ id: 'chat-cut', text: cutText('an answer', capOf(t.text)) }] : [];
  return [
    ...(t.cut ? [{ id: 'chat-cut', text: t.live ? `… it goes on. Fleet shows the first ${WORDS_LIVE.toLocaleString('en')} characters while Claude writes.` : cutText('what Claude says between two steps', capOf(t.text)) }] : []),
    ...(t.lost ? [{ id: 'chat-lost', text: 'Some of these words did not reach Fleet.' }] : []),
    ...(t.stopped ? [{ id: 'chat-stopped', text: 'It may have been cut short here.' }] : []),
    ...(t.last ? [{ id: 'chat-last', text: 'Fleet keeps no more of what Claude says between the steps of this turn.' }] : []),
  ];
}

/** Drawn again only when it, or the day, is another one (`today`: a time names its day once that is over). Its side says to the eye whose words they are, and its name to who hears it.
 *  `dated`: no line over it says that time already. */
const Line = memo(function Line({ t, now, dated, row }: { t: Turn; now: boolean; dated: boolean; row: (id: number, e: HTMLElement | null) => void; today: string }) {
  const own = (e: HTMLElement | null) => row(t.id, e), writes = isWritten(t), written = useRef(false);
  written.current ||= writes;
  if (t.kind === 'steps') return <div ref={own}><Steps t={t} now={now} /></div>;
  if (t.kind === 'report') return <div ref={own}><Report t={t} /></div>;
  if (t.kind === 'error') return <div ref={own} className="chat-error" role="group" aria-label="The turn stopped with an error" data-testid="chat-error">{t.text || 'The turn stopped with an error.'}</div>;
  if (t.kind === 'told') return (
    <div ref={own} className="chat-told" role="group" aria-label="Prompt" data-testid="chat-told">
      {dated && <Said at={t.at} />}
      <div className="chat-bubble">{!!t.pictures && <span className="chat-pictures" data-testid="chat-pictures"><Icon name="image" size={14} /> {picturesText(t.pictures)}</span>}{t.text === null ? <span className="muted">Its words are not kept.</span> : t.text}{t.cut && <Cut of="a prompt" cap={PROMPT_CAP} />}</div>
    </div>
  );
  // It stays the element it is as it is done: a new one in its place throws whoever reads there up in WebKit, and loses what was marked in it. So it says nothing by itself, then or later (`Heard` does).
  return (
    <div ref={own} className="chat-answer" role="group" aria-label="Claude" aria-live={written.current ? 'off' : undefined} data-testid={t.kind === 'answer' ? 'chat-answer' : 'chat-says'} data-live={writes || undefined}>
      {dated && <Said at={t.at} />}
      <div className="rich"><Rich text={t.text} manifest={null} />{notesOf(t).map((n) => <p key={n.id} className="muted small" data-testid={n.id}>{n.text}</p>)}</div>
    </div>
  );
});

/** How long what was told stands there: a screen reader has taken it by then, and who reads on by hand does not find it a second time. */
const HEARD_MS = 7000;
/** What Claude writes, told to who hears the page once it is done: each part once and whole, and of one that turns out to be longer the rest. Its own line stays as it is and tells nothing. `off`: nothing is told yet. */
function Heard({ turns, off }: { turns: readonly Turn[]; off: boolean }) {
  /** Of each message that was seen being written: what of it was told, null while nothing was. */
  const told = useRef(new Map<string, string | null>()), [says, setSays] = useState<ReadonlyArray<{ key: string; text: string }>>([]);
  useEffect(() => {
    const now = turns.flatMap((t) => {
      const of = messageOf(t), had = of === undefined ? undefined : told.current.get(of);
      if ((t.kind !== 'says' && t.kind !== 'answer') || of === undefined) return [];
      if (isWritten(t)) { if (had === undefined) told.current.set(of, null); return []; }
      // (Of an older answer the page has only the beginning again once the next is there.)
      if (had === undefined || (had !== null && had.startsWith(t.text.trimEnd()))) return [];
      told.current.set(of, t.text.trimEnd());
      return [{ key: `${of} ${had?.length ?? 0}`, text: [plainText(had !== null && t.text.startsWith(had) ? t.text.slice(had.length) : t.text, (id) => id), ...notesOf(t).map((n) => n.text)].join('\n') }];
    });
    if (now.length) setSays((was) => [...was, ...now]);
  }, [turns]);
  useEffect(() => { if (!says.length) return undefined; const t = setTimeout(() => setSays([]), HEARD_MS); return () => clearTimeout(t); }, [says]);
  return <div className="sr" aria-live={off ? 'off' : 'polite'} data-testid="chat-heard">{says.map((x) => <p key={x.key}>{x.text}</p>)}</div>;
}

/** By which a line stays the same one on the page, whatever its `id` is by then. */
const messageOf = (t: Turn): string | undefined => ((t.kind === 'says' || t.kind === 'answer') && t.of) || undefined;
/** The lines that say when: each prompt, and all that Claude says, but for the time that the one before it says already. */
function datedOf(turns: readonly Turn[]): Set<number> {
  const out = new Set<number>();
  let said = '';
  for (const t of turns) if (t.kind === 'told' || t.kind === 'answer' || t.kind === 'says') { const when = whenText(t.at); if (when !== said) out.add(t.id); said = when; }
  return out;
}
/** What stands in an empty one, or null. */
function emptyText(s: SessionInfo, load: Talk['load']): string | null {
  if (load === 'loading') return 'Loading the conversation…';
  if (load === 'failed') return null; // that is said by itself
  return s.state === 'exited' ? 'Nothing was said in this session.' : s.state === 'spawning' ? 'Claude Code is starting…' : 'Nothing has been said yet.';
}
const ASKS = 'It waits for your answer, above.';
/** What it is at, at the end of the conversation, or null: the header has its state in every case. */
function atNow(s: SessionInfo, last: Turn | undefined): string | null {
  if (s.state === 'exited') return 'This session has ended.';
  if (atItsGate(s)) return null; // that is said above (Asks.tsx)
  if (s.state === 'awaiting-permission' || (s.state === 'gate' && asksItsFolder(s))) return ASKS;
  if (s.state !== 'busy') return null;
  const step = last?.kind === 'steps' ? last.steps.findLast((x) => x.state === 'open') : undefined;
  return step ? `${stepText(step)}…` : 'Claude is working…';
}

/** Each send of the owner's from this page, counted: with one they go to the end, wherever they were reading. */
function useSends(id: string): number {
  const { sending } = useOnItsWay(id), was = useRef(sending), n = useRef(0);
  if (sending && !was.current) n.current++;
  was.current = sending;
  return n.current;
}

/** Whether they are at this page: not from when it goes out of sight, or loses its link to the hub, until all that came meanwhile is here. One that is opened without that link is looked at as it is. */
function useThere(behind: boolean): boolean {
  const { connected, greeted } = useFleet(), looked = usePageShown(), [linked, setLinked] = useState(connected), [gone, setGone] = useState(!looked);
  if (connected && !linked) setLinked(true);
  if (!gone && (!looked || (linked && !connected))) setGone(true);
  if (gone && looked && connected && greeted && !behind) setGone(false);
  return !gone;
}

export function Chat({ s, online, talk: { turns, load, more, again, behind = false }, drawn = true, onAsked }: { s: SessionInfo; /** Its computer is there. */ online: boolean; talk: Talk; /** Not while its session's browser stands in its place (browser.css). */ drawn?: boolean; /** To what it asks, over the conversation. */ onAsked: () => void }) {
  const lost = useLost() !== null, live = online && !lost, last = turns.at(-1), now = atNow(s, last), shown = s.state === 'exited' || live ? now : null;
  const lines = useMemo(() => turns.map((t) => ({ id: t.id, of: messageOf(t), kind: t.kind === 'answer' ? 'her' as const : t.kind === 'steps' || t.kind === 'report' ? 'act' as const : t.kind === 'told' ? 'you' as const : t.kind, ...(t.kind === 'says' || t.kind === 'answer' ? { letters: t.text.length, short: t.cut && (t.kind === 'says' || t.text.length > REPLY_CAP) } : {}) })), [turns]);
  const said = turns.findLast((t) => t.kind === 'answer' || t.kind === 'told' || t.kind === 'report' || t.kind === 'says'), turn = turns.findLastIndex((t) => t.kind !== 'steps' && t.kind !== 'says');
  const reading = useReading(lines, load, said?.kind === 'answer' ? said.id : null, useSends(s.id), `${shown ?? ''}`, drawn, undefined, useThere(behind));
  // What was said before is not read out as it loads: only what comes after.
  const [heard, setHeard] = useState(false);
  useEffect(() => setHeard(load !== 'loading'), [load]);
  const empty = turns.length ? null : emptyText(s, load), today = new Date().toDateString(), dated = useMemo(() => datedOf(turns), [turns, today]);
  return (
    <Before on={reading.key} tell={reading.before}>
      <div className="chat">
        <div ref={reading.box} className="chat-lines" tabIndex={0} role="log" aria-live={heard ? undefined : 'off'} aria-label="The conversation" data-testid="chat" data-history={load}
          onScroll={reading.scrolled} onWheel={reading.wheeled} onTouchMove={reading.drags} onPointerDown={reading.hold} onKeyDown={reading.keyed} onClick={reading.pressed}>
          <div ref={reading.lines} className="chat-column">
            {load === 'failed' && <div className="chat-note" data-testid="chat-failed">The conversation {turns.length ? 'before this ' : ''}did not load. <button className="btn btn-small" onClick={again} data-testid="chat-retry">Try again</button></div>}
            {more && turns.length > 0 && <div className="chat-note" data-testid="chat-more">What came before this is not shown here.</div>}
            {empty && <div className="chat-note" data-testid="chat-empty">{empty}</div>}
            {turns.map((t, i) => <Line key={messageOf(t) ?? t.id} t={t} dated={dated.has(t.id)} now={live && i > turn && (s.state === 'busy' || s.state === 'awaiting-permission')} row={reading.row} today={today} />)}
            {shown && <div className="chat-now muted" data-testid="chat-now">{shown}{shown === ASKS && <> <button type="button" className="link-btn" onClick={onAsked} data-testid="chat-to-asked">Show it</button></>}</div>}
          </div>
        </div>
        <Heard turns={turns} off={!heard} />
        {reading.fresh && <button className="btn btn-small chat-new" onClick={() => reading.go()} aria-label="Go to what is new" data-testid="chat-new"><Icon name={reading.fresh.above ? 'up' : 'down'} size={14} /> New</button>}
      </div>
    </Before>
  );
}
