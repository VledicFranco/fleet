// The tray of what needs the owner (UX.md rule 2): it stays over the canvas wherever that is panned, and steps aside
// while any panel is open (the status line keeps the count in view). Each thing is one card, answered in one tap where it
// stands. On a phone it is a sheet at the canvas's foot that shows the first one and opens to all of them. A card the owner may be
// about to answer keeps its place, and what is new waits behind it; only what holds up work passes news that nobody touches.
// What was answered stays a moment, taking no tap. A card that moved all the same takes none either, until it stood still
// (kit, AnswerButton). People who wrote are no decision (H-22): one quiet line, the last, that opens to their messages. The cards
// are built by decide.ts; this file draws them and sends the answer to the hub.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { answer, errorText, give, MOVES_MS, notCounted, post, stillAsked, ui, unanswered, wsManager, type Press, type StillAsked } from '../data/index.ts';
import { AskedFor, Glyph, Host, Icon, navigate, sessionPath, SETTLE_MS, spanText, ToneIcon, whenText, useSteady, YES_MS, AnswerButton, askedClass, isSite, type Fix } from '../kit/index.ts';
import type { SessionInfo } from '@fleet/protocol';
import { holdsUp, type Answer, type Decision, type Option, type People } from './decide.ts';

const ICON: Record<Decision['kind'], string> = { card: 'target', permission: 'alert', trust: 'shield', gate: 'login', limited: 'gauge', account: 'user', suggestion: 'bot', task: 'check', connection: 'plug', plugin: 'bell', rule: 'sliders' };

/** What the plugins' own answers do: the plugins' view runs them, and this one knows only that it can ask. */
export interface PluginActs {
  press(p: Press, label: string, confirm?: string): Promise<void>;
  mend(connection: string, fix: Fix): Promise<void>;
  openLink(href: string): void;
}

/** The hub call behind each answer. Owner-only routes: the hub decides by the cookie, never by this page. */
async function send(d: Decision, o: Option, plugins: PluginActs): Promise<void> {
  const session = `/api/sessions/${encodeURIComponent(d.sessionId ?? '')}`;
  switch (o.answer) {
    case 'card': if (o.card) await post(`/api/cards/${encodeURIComponent(o.card.id)}/answer`, { option: o.card.option }); return;
    case 'rule': case 'no-rule': if (o.rule) await give(`/api/cards/${encodeURIComponent(o.rule.id)}/rule`, o.answer === 'rule' ? { grant: true, words: o.rule.words } : { grant: false }); return;
    case 'approve': await answer({ id: d.sessionId!, pendingPermission: d.asked }, 1); return;
    case 'deny': await answer({ id: d.sessionId!, pendingPermission: d.asked }, 3); return;
    case 'trust': await give(`${session}/trust`); return;
    case 'handoff': await give(`${session}/handoff`); ui.toast('ok', 'Switching account…'); return;
    case 'confirm': await give(`/api/tasks/${d.taskId}/confirm`, { ok: true }); return;
    case 'reject': await give(`/api/tasks/${d.taskId}/confirm`, { ok: false }); return;
    case 'login': navigate(sessionPath((await post<SessionInfo>(`/api/accounts/${encodeURIComponent(d.accountId ?? '')}/login`)).id)); return;
    case 'press': if (o.press) await plugins.press(o.press, o.label, o.confirm); return;
    case 'mend': if (d.connectionId && o.fix) await plugins.mend(d.connectionId, o.fix); return;
    case 'link': if (o.href) plugins.openLink(o.href); return;
    case 'go': if (o.to) navigate(o.to); return;
  }
}

/** Whether what the card asks is still asked, for an answer whose reply was lost: by what the hub says, for the card itself goes with its computer, and under a panel. */
function asked(d: Decision, o: Option): StillAsked {
  if (o.card) return stillAsked.card(o.card.id);
  if (o.rule) return (o.answer === 'rule' ? stillAsked.grant : stillAsked.offer)(o.rule.words);
  if (d.kind === 'task' && d.taskId !== undefined) return stillAsked.task(d.taskId);
  const s = wsManager.getState().sessions.find((x) => x.id === d.sessionId);
  if (!s) return () => false; // it was removed: nobody asks
  return d.kind === 'permission' ? stillAsked.permission({ ...s, pendingPermission: d.asked }) : d.kind === 'trust' ? stillAsked.trust(s) : stillAsked.account(s);
}

/** What ends the card: its buttons stay off until it goes, or for SETTLE_MS (a folder's yes: YES_MS) when it does not. */
const ENDS: ReadonlySet<Answer> = new Set<Answer>(['card', 'approve', 'deny', 'trust', 'handoff', 'confirm', 'reject', 'rule', 'no-rule']);
/** How long after the pointer, the finger or the keyboard left the tray its cards still keep their places. */
const NEAR_MS = 4000;

/** Whether the owner is at the tray: a pointer rests on it, or it or the keyboard was there until a moment ago. */
function useNear() {
  const [near, setNear] = useState(false);
  const left = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), over = useRef(false);
  useEffect(() => () => clearTimeout(left.current), []);
  const now = (v: boolean) => { clearTimeout(left.current); setNear(v); };
  const leave = () => { clearTimeout(left.current); if (!over.current) left.current = setTimeout(() => setNear(false), NEAR_MS); };
  return {
    near, leave, come: () => now(true),
    // A finger that is lifted rests nowhere, and a phone locked under one may never say that it left.
    enter: (e: { pointerType?: string }) => { over.current = e.pointerType !== 'touch'; now(true); },
    exit: () => { over.current = false; leave(); },
    /** Only a pointer that rests there still counts; `all`: nor does that, the tray itself is gone. */
    forget: (all = false) => { if (all) over.current = false; now(over.current); },
  };
}

/** Nothing is sent while the hub is out of reach; a page elsewhere, or a panel, still opens. */
const NEEDS_HUB = (a: Answer) => a !== 'link' && a !== 'go';

/** Kept mounted for as long as the tray may show: only so does a question that comes right after the last answer find that answer's card still in its place. */
export function Decisions({ items, count, elsewhere = false, calm = null, people = null, lost, greeted, returns, glanced = false, sheet, open, onOpen, onStands, onCard, plugins }: {
  items: Decision[]; count: number; lost: boolean;
  /** What the head says where nothing is counted (calm.ts): that no decision waits, or which computer is offline or full. Null: the page cannot know. */
  calm?: string | null;
  /** The people who wrote (H-22): counted nowhere, and the last line of the tray. */
  people?: People | null;
  /** Something is asked beside the tray (her folder question, in her conversation) and not counted here: then the tray never says that nothing needs the owner. */
  elsewhere?: boolean;
  /** False while the page is being told what waits, as it opens or is seen again (data/ws.ts): no card has a place to keep, so the first in the fixed order is the first shown. */
  greeted: boolean;
  /** Changes each time it is seen again (data/ws.ts), also before what waited the last time was told: what was read then is old. */
  returns: number;
  /** The last time after a glance at something else: an opened tray is read on where it was. */
  glanced?: boolean;
  /** Drawn as a sheet at the foot of a phone: one at a time until it is opened. */
  sheet: boolean; open: boolean; onOpen: (v: boolean) => void; plugins: PluginActs;
  /** Told whether the tray is drawn, before anybody sees it come or go. */
  onStands?: (v: boolean) => void;
  /** The same of a decision card on the folded sheet, the one just answered too, for as long as it is drawn there: what gives it room gives it until then. */
  onCard?: (v: boolean) => void;
}) {
  // A card answered with the keyboard takes the focus with it as it goes: it goes on at the head of the tray.
  const head = useRef<HTMLButtonElement>(null), byKey = useRef(false);
  const { near, come, enter, leave, exit, forget } = useNear();
  // What the sheet shows is being read. Beside the canvas the order is the fixed one until the owner comes to it.
  // The last of what the hub tells comes in the same drawing as `greeted`: from the one after it, what stands there was seen. So it was
  // where the owner touched it before: the card they answer stays its moment, and the next does not come under a second tap.
  const [read, setRead] = useState(greeted);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!greeted && open && glanced) return;
    setRead(greeted);
    if (greeted) return;
    forget();
    // The words of a card scroll by themselves where the sheet has no room for them (decisions.css), and they begin with what is asked.
    for (const e of [list.current, ...(list.current?.querySelectorAll('.decision-body') ?? [])]) e?.scrollTo({ top: 0 });
  }, [greeted, returns]);
  const rows = useSteady(items, (d) => d.key, !read ? 0 : sheet ? (open ? Infinity : 1) : open && near ? Infinity : 0, near ? undefined : holdsUp);
  const shown = open ? rows : sheet ? rows.slice(0, 1) : [];
  // People who wrote: one line behind all that waits, and on the folded sheet only where nothing does. Opened, their messages stand under it, each
  // in its place while it is read, as a card is (a sheet is read while it is open, the tray beside the canvas while the owner is at it): one taken back
  // from a toast is where it was. Folded again, or with the tray, they are gone at once.
  const [told, setTold] = useState(false);
  useEffect(() => { if (!open) setTold(false); }, [open]);
  const said = useSteady(open && told && people ? people.messages : [], (d) => d.key, open && told && read && (sheet || near) ? Infinity : 0);
  const line = people !== null && (open || (sheet && !rows.length));
  // Opened, the line goes to the head of the list: its messages stand under it in sight, not under the tray's foot behind all that waits.
  const lineAt = useRef<HTMLButtonElement>(null), telling = open && told;
  useLayoutEffect(() => {
    const l = list.current, b = lineAt.current;
    if (telling && l && b) l.scrollTo({ top: l.scrollTop + b.getBoundingClientRect().top - l.getBoundingClientRect().top });
  }, [telling]);
  const places = shown.map((r) => `${r.key} ${r.gone}`).join('\n');
  useEffect(() => { if (byKey.current && document.activeElement === document.body) head.current?.focus(); }, [places]);
  // How far the list is scrolled: on the folded sheet the count goes up with it (decisions.css, --up). One that is drawn anew stands at its beginning.
  const listed = shown.length > 0 || line || said.length > 0, up = () => head.current?.style.setProperty('--up', `${list.current?.scrollTop ?? 0}px`);
  useLayoutEffect(up, [listed]);
  // Where a rule is offered and nothing counts, the head names it: folded beside the canvas none of it is in sight. Without one, what stands there was just answered.
  const named = items.some((d) => d.kind === 'rule') && (elsewhere || (!open && !sheet));
  // The same of the people who wrote, where no rule is named: folded beside the canvas their line is not in sight.
  const wrote = people !== null && !named && !open && !sheet;
  // Where nothing may be claimed (the hub is away) or what is counted is asked elsewhere, the head has no word in sight: for who hears the page it is named by
  // what the tray holds, and by that it is drawn quiet, as all in it is (decisions.css, .tray-head:has(.tray-calm)).
  const unsaid = count === 0 && !named && !wrote && (elsewhere || !calm);
  const holds = items.some((d) => d.kind === 'rule') ? 'A rule is offered' : people ? 'People who wrote' : 'Answered';
  // A line of a connection that is not read now is from when it was: a clock stands before it, which no width cuts, and the words where the names end, so that
  // on a phone the names keep their room. The head, which names nobody, says them whole.
  const wroteIcon = people?.old ? 'clock' : 'chat', wroteWhen = people?.old ? ', when last read' : '';
  // Gone from under the pointer or the focus, the tray is told of neither leaving.
  const there = rows.length > 0 || people !== null || said.length > 0;
  useEffect(() => { if (!there) { byKey.current = false; forget(true); } }, [there]);
  useLayoutEffect(() => { onStands?.(there); }, [there]);
  const card = sheet && !open && shown[0]?.item.kind === 'card';
  useLayoutEffect(() => { onCard?.(card); }, [card]);
  useLayoutEffect(() => () => { onStands?.(false); onCard?.(false); }, []);
  if (!there) return null;
  return (
    <section className={`tray${sheet ? ' tray-sheet' : ''}${open ? ' open' : ''}`} data-testid="needs-you" aria-label={count > 0 ? 'Needs you' : holds}
      onPointerEnter={enter} onPointerDown={(e) => { enter(e); setRead(true); }} onPointerLeave={exit}
      onFocus={(e) => { byKey.current = e.target.matches(':focus-visible'); if (byKey.current) { come(); setRead(true); } /* a button that was tapped keeps the focus long after the finger left */ }} onBlur={(e) => { if (e.relatedTarget) byKey.current = false; leave(); }}>
      <button ref={head} className="tray-head" onClick={() => { if (!open && line && !rows.length) setTold(true); onOpen(!open); }} aria-expanded={open} data-testid="needs-you-toggle">
        {count > 0
          ? <><ToneIcon tone="needs-you" size={18} label="" /><b>{count}</b><span className="sr" role="status">{count === 1 ? 'thing needs you' : 'things need you'}</span></>
          : <>
            {!elsewhere && calm && <span className={named || wrote ? 'sr' : 'tray-calm'} role="status">{calm}</span>}
            {named && <span className="tray-calm tray-rule"><Icon name="sliders" size={16} />A rule?</span>}
            {wrote && <span className="tray-calm tray-rule"><Icon name={wroteIcon} size={16} />{people.says}{wroteWhen}</span>}
            {unsaid && <span className="sr tray-calm">{items.some((d) => d.kind === 'rule') ? 'A rule?' : people ? `${people.says}${wroteWhen}` : 'Answered'}</span>}
          </>}
        <span className="grow" />{(!sheet || rows.length + Number(people !== null) > 1 || !rows.length || ['card', 'rule'].includes(rows[0].item.kind)) && <Icon name={open ? (sheet ? 'down' : 'up') : sheet ? 'up' : 'down'} size={16} />}
      </button>
      {listed && (
        <div ref={list} className="tray-list" onScroll={up}>
          {shown.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={plugins} />)}
          {line && (
            <button ref={lineAt} type="button" className="tray-people" aria-expanded={open && told} onClick={() => { setTold(!open || !told); if (!open) onOpen(true); }} data-testid="people-wrote">
              <Icon name={wroteIcon} size={16} /><b>{people.says}</b><span className="tray-people-names">{people.names.join(', ')}{people.old && ' (when last read)'}</span><Icon name={open && told ? 'up' : 'down'} size={14} />
            </button>
          )}
          {said.map((r) => <DecisionCard key={r.key} d={r.item} gone={r.gone} lost={lost} plugins={plugins} />)}
        </div>
      )}
    </section>
  );
}

/** A question that ends within two days says until when it can be answered: then it goes, and nobody's answer is no yes. */
const SOON_MS = 2 * 86_400_000;
const answerBy = (d: Decision): string => (d.kind === 'card' && d.until && Date.parse(d.until) - Date.now() < SOON_MS ? `Answer by ${whenText(d.until)}` : '');
const when = (d: Decision): string => (d.kind === 'plugin' ? spanText(d.at, d.until) : '');

/** A longer question is read, not seen at a glance: it keeps the size of the words around it, so that the answers keep their room. */
const LONG = 100;

/** What is asked. The command, the file or the plan a permission is about is set as one, word for word, under what is wanted with it. */
function Asked({ d }: { d: Decision }) {
  const exact = d.asked?.summary;
  return exact && d.what.endsWith(exact) ? <>{d.what.slice(0, -exact.length)}<span className={askedClass(d.asked!, exact)} data-testid="decision-exact"><AskedFor key={exact} text={exact} whole={isSite(d.asked!)} /></span></> : <>{d.what}</>;
}

/** How much room more than the cut card's words need there must be for a reason that opened by itself to be cut again: under that it stays as it is. */
const SPARE = 4;

/**
 * Why a card is asked. On a phone's closed sheet it is two lines, and says how many more there are (decisions.css): a tap shows them where they
 * stand. The sheet grows upward then, so no answer comes under the finger, and none is given by that tap. It is cut only where that spares the
 * owner something: one line alone is not hidden (the words that would say so take the room it does), and while the card's words scroll (her
 * conversation dragged high under the sheet) it is whole, one swipe away as before and no tap more.
 */
function Why({ text }: { text: string }) {
  const words = useRef<HTMLParagraphElement>(null);
  /** Whole: `asked` for by a tap, or for one line, and so it stays; `room`, by itself while the card's words would scroll with it cut. */
  const [open, setOpen] = useState<'asked' | 'room' | null>(null);
  const [more, setMore] = useState(0);
  /** How high the card's words were with it cut, as it opened by itself: with room for that again it is cut again. */
  const cut = useRef(0);
  // Before it is drawn, and again as its box or that of the card's words changes, in the frame that changed it (no drawing is under way as an
  // observer calls): at no moment does a part of it look like the whole, nor does it say of the whole that more is hidden.
  useLayoutEffect(() => {
    const e = words.current!, body = e.closest<HTMLElement>('.decision-body');
    const look = (drawn: boolean) => {
      if (open === 'room') { if (body!.clientHeight >= cut.current + SPARE) setOpen(null); return; }
      if (open) return;
      const hidden = e.scrollHeight - e.clientHeight;
      const lines = hidden > 1 ? Math.max(1, Math.round(hidden / (parseFloat(getComputedStyle(e).lineHeight) || hidden))) : 0;
      setMore(lines);
      if (lines === 1) setOpen('asked');
      // Not as it is first drawn: what stands under the sheet has not given way to its answers yet (mission/sheet.ts), and the words' room is not theirs yet.
      else if (drawn && lines > 1 && body !== null && body.scrollHeight - body.clientHeight > 1) { cut.current = body.scrollHeight; setOpen('room'); }
    };
    look(false);
    const sizes = new ResizeObserver(() => flushSync(() => look(true)));
    for (const one of body ? [e, body] : [e]) sizes.observe(one);
    return () => sizes.disconnect();
  }, [text, open]);
  return (
    <>
      <p ref={words} className={`decision-why${open ? ' open' : ''}`} tabIndex={-1} data-testid="decision-why">{text}</p>
      {!open && more > 0 && (
        <button type="button" className="asked-more decision-more" onClick={() => { setOpen('asked'); words.current?.focus({ preventScroll: true }); }} data-testid="decision-more">
          <Icon name="down" size={13} />{more} more lines
        </button>
      )}
    </>
  );
}

/** Told that an answer to the card with this key goes out (`given`), and, false, that nothing is waited for from it any more: it was refused, or no reply came to it. */
export type OnAnswer = (key: string, given: boolean) => void;

/** One card: in the tray, and in the panel of the session that asks (AskedHere.tsx). */
export function DecisionCard({ d, gone, lost, plugins, onAnswer }: { d: Decision; gone: boolean; lost: boolean; plugins: PluginActs; onAnswer?: OnAnswer | undefined }) {
  const [busy, setBusy] = useState(false);
  /** The answer that was sent, marked until the card goes. */
  const [said, setSaid] = useState<Answer | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  /** What its answers answer. Each card has its own, so a chat that goes on beside a question does not hold that one up. */
  const asks = `${d.key}\n${d.who}\n${d.what}\n${d.yes ?? ''}`;
  const choose = async (o: Option) => {
    if (gone || busy) return;
    const ends = ENDS.has(o.answer);
    const sent = () => { setSaid(o.answer); setChosen(o.card?.option ?? null); };
    const still = asked(d, o);
    setBusy(true);
    if (ends) onAnswer?.(d.key, true);
    try {
      await send(d, o, plugins);
      if (ends) { sent(); await new Promise((r) => setTimeout(r, o.answer === 'trust' ? YES_MS : SETTLE_MS)); }
    } catch (e) {
      if (!ends) { ui.toast('err', `«${o.label}» did not work`, errorText(e)); return; }
      if (unanswered(e)) sent(); // it may count: it stands as given until that is known
      await notCounted(e, still, o.answer === 'handoff' ? MOVES_MS : o.answer === 'trust' ? YES_MS : undefined);
      onAnswer?.(d.key, false);
    } finally { setBusy(false); setSaid(null); setChosen(null); }
  };
  const time = when(d), by = answerBy(d);
  /** Which button was pressed: a decision card's options all answer alike. */
  const pressed = (o: Option) => said === o.answer && (!o.card || o.card.option === chosen);
  // Opening is the whole card's when it has answers of its own, also where none of those is marked as the one to press; alone, or as the first of them, it is a button.
  const go = d.options.length > 1 ? d.options.findLast((o, i) => i > 0 && o.answer === 'go') : undefined;
  const answers = d.options.filter((o) => o !== go);
  return (
    // With more than one thing to answer, the words are what an answer allows: shown whole.
    <article className={`decision decision-${d.kind}${d.kind === 'card' || d.options.filter((o) => o.answer === 'press').length > 1 ? ' decision-asks' : ''}${d.stuck ? ' decision-stuck' : ''}${d.quiet ? ' decision-quiet' : ''}${gone || said ? ' gone' : ''}`} data-testid={gone ? undefined : d.testId} data-kind={d.kind} data-key={d.key}>
      <span className="decision-icon"><Glyph icon={d.icon ?? ICON[d.kind]} size={17} /></span>
      <div className="decision-body" data-testid="decision-body">
        <p className={`decision-what${d.what.length - (d.asked?.summary.length ?? 0) > LONG ? ' decision-long' : ''}`}><b>{d.who}</b> {by && <><time className="decision-by" dateTime={d.until}>{by}</time> </>}{(time || d.what) && <span title={d.what}>{time && <time>{time}</time>}<Asked d={d} /></span>}</p>
        {d.gist && <p className="decision-gist"><Icon name="sparkles" size={12} /><span className="sr">Written by a model: </span>{d.gist}</p>}
        {d.why && <Why text={d.why} />}
        {d.outside?.map((o, i) => <blockquote key={i} className="decision-outside" data-testid="decision-outside"><span className="sr">Quoted, written by </span><cite>{o.from}</cite>{o.text}</blockquote>)}
        {d.effect && d.kind !== 'card' && <p className="muted small">{d.effect}</p>}
        {d.from && <span className="pi-from">{d.from}</span>}
      </div>
      {go && <AnswerButton answers={asks} className="icon-btn decision-go" disabled={gone} onClick={() => void choose(go)} aria-label={`${go.label}: ${d.who}`} title={go.label} data-testid={go.testId}><Icon name="forward" size={16} /></AnswerButton>}
      {d.yes && <p className="decision-yes" data-testid="decision-yes">{d.yes}</p>}
      {/* How it is undone stands right above the answers, outside the words that scroll by themselves (decisions.css). */}
      {d.effect && d.kind === 'card' && <p className="decision-undo" data-testid="decision-undo">{d.effect}</p>}
      {answers.length > 0 && (
        <div className="decision-options">
          {answers.map((o, i) => (
            <AnswerButton key={`${o.answer}:${o.testId}:${i}`} answers={asks} className={`btn btn-small${o.primary ? ' btn-primary' : ''}`} disabled={busy || gone || (lost && NEEDS_HUB(o.answer))} onClick={() => void choose(o)} data-testid={o.testId}>
              {pressed(o) ? <Icon name="check" size={13} /> : o.icon && <Glyph icon={o.icon} size={13} />}{o.recommended ? <span>{o.label} <small className="decision-rec">Recommended</small></span> : o.label}{o.href && <Host href={o.href} />}
              {o.cost && <small className="decision-cost">Costs: {o.cost}</small>}
            </AnswerButton>
          ))}
        </div>
      )}
    </article>
  );
}
