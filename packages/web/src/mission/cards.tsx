// One card of the canvas, by its kind. Each is drawn for two distances at once, and the stylesheet shows the right part
// (mission.css, by the canvas's data-distance): from mid-way the state's shape and the name, large; from near, all of it.
// The whole card is one button that opens it; its own buttons lie on top, and only from near, where they are large enough
// to press. State is a shape and a colour, said in words only where the owner must act; whoever does not see it hears it
// (ToneIcon's hidden text).
import { memo, useContext, type ReactNode } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { OpenTask } from './ask.ts';
import { errorText, named, post, ui, useCommander } from '../data/index.ts';
import { accountRefused, attention, cardPath, connectionPath, connectPath, DomainTag, Glyph, Icon, Meter, navigate, PLAN_ENDED, relTime, sessionAbout, sessionFolder, sessionPath, SessionTakes, sessionWords, shortPath, taskEnded, taskReasonText, taskStatusText, taskUnsolved, TONE_WORDS, ToneIcon, usageBack, UsageFigure, usageLine, usageNow, usageOld, usageRead, usageSaid, useLost, useTick, workstreamPath, type Tone } from '../kit/index.ts';
import { Body, mend } from '../plugins/index.ts';
import { watchBrowser } from '../browser/index.ts';
import { gistOf, nextText, waitsText } from '../workstreams/index.ts';
import { endedOn, type Card, type OnAccount } from './scene.ts';

/** Opens the login of an account in a session of its own. */
export async function logInAccount(id: string): Promise<void> {
  try { navigate(sessionPath((await post<SessionInfo>(`/api/accounts/${encodeURIComponent(id)}/login`)).id)); } catch (e) { ui.toast('err', 'That login did not start', errorText(e)); }
}

/** The account a session runs on; while its move shows, from which to which. */
export const AccountWords = ({ on }: { on: OnAccount }) => (on.movedFrom === undefined ? <span>{on.account}</span>
  : <span className="mc-moved" data-testid="moved"><span>{on.movedFrom}</span>→<span>{on.account}</span></span>);

function Frame({ tone, unsolved, name, says, gist, figures, where, about, open, testId, icon, className = '', data, children }: {
  tone: Tone; /** Done, and not solved (`ToneIcon`). */ unsolved?: boolean; name: string; says: string;
  /** The one line that is worth reading from mid-way. */
  gist?: ReactNode;
  /** What is to be read first of all from mid-way, on a line of its own. */
  figures?: ReactNode;
  /** The computer it is on, where its name alone does not tell it from another. */
  where?: string;
  /** What the pointer shows over the card, which lies under its button: whole, what the near face may cut. */
  about?: string;
  open: () => void; testId: string; icon?: ReactNode; className?: string; data?: Record<string, string | undefined>; children: ReactNode;
}) {
  return (
    <article className={`mc mc-tone-${tone} ${className}`} data-tone={tone} data-testid={testId} {...data}>
      <button className="mc-open" onClick={open} aria-label={`${name}: ${says}. Open`} title={about} data-testid="card-open" />
      <div className="mc-mid" aria-hidden="true"><span className="mc-mid-mark">{icon && <span className="mc-mid-kind">{icon}</span>}<ToneIcon tone={tone} unsolved={unsolved} size={icon ? 25 : 36} label="" /></span><span className="mc-mid-text"><b>{name}</b>{figures}{where && <small>{where}</small>}{gist && <small>{gist}</small>}</span></div>
      <div className="mc-near">{children}</div>
    </article>
  );
}

const Head = ({ tone, unsolved, name, icon, children }: { tone: Tone; unsolved?: boolean; name: string; icon?: ReactNode; children?: ReactNode }) => (
  <header className="mc-head">{icon}<b className="mc-name" title={name}>{name}</b>{children}<ToneIcon tone={tone} unsolved={unsolved} size={17} /></header>
);

type Of<K extends Card['kind']> = Extract<Card, { kind: K }>;

function Session({ c }: { c: Of<'session'> }) {
  const s = c.session;
  const why = attention(s, c.suggestions, c.tone !== 'unknown', c.asks);
  const says = sessionWords(s, c.tone, why);
  const browsing = c.browsing ?? null;
  /** Its line has room unless the two lines a card holds are taken: then the mark stands beside its name. */
  const lined = browsing !== null && !(c.task && c.answerWaits);
  /** How its task ended and what that was for: from mid-way that is worth the line its account has otherwise. */
  const ended = endedOn(c), end = ended && <><span className="mc-end"><ToneIcon tone="done" unsolved={taskUnsolved(ended)} size={20} label="" /></span>{ended.objective}</>;
  /** The mark of an open browser: it leads to the picture, which the map does not draw. */
  const look = browsing !== null && <button className="mc-flag mc-look" onClick={() => { watchBrowser(s.id); navigate(sessionPath(s.id)); }} aria-label={`${s.name} ${browsing}. Watch its browser`} title={`${browsing}: watch its browser`} data-testid="browsing-mark"><Icon name="globe" size={13} /></button>;
  return (
    <Frame tone={c.tone} name={s.name} says={`${says}${ended ? `, ${taskStatusText(ended.status)}: ${ended.objective}` : ''}${browsing ? `, ${browsing}` : ''}`} gist={<>{browsing && <span className="mc-globe" data-testid="browsing-mark-mid"><Icon name="globe" size={18} /></span>}{end || <AccountWords on={c} />}</>} about={sessionAbout(s, c.account, c.domain)} open={() => navigate(sessionPath(s.id))} testId={`session-card-${s.name}`} className="mc-session">
      <Head tone={c.tone} name={s.name} icon={s.role === 'supervisor' ? <Icon name="bot" size={14} /> : undefined}>
        {c.suggestions > 0 && <span className="mc-flag" data-testid="suggestion-count" title={named('Lysica\'s suggestions waiting')}><Icon name="bot" size={12} />{c.suggestions}</span>}
        {!why && <SessionTakes id={s.id} short className="mc-flag" />}
        {!lined && look}
        <span className={why ? 'mc-word' : 'sr'} data-testid="state-badge" data-state={s.state}>{says}</span>
      </Head>
      {/* A move has the line to itself while it shows: both names would not fit beside the rest. */}
      <p className="mc-meta">
        {c.movedFrom === undefined && <span className="mc-part"><Icon name="folder" size={12} /><span>{sessionFolder(s)}</span></span>}
        <span className="mc-part"><Icon name="user" size={12} /><AccountWords on={c} /></span>
        {c.movedFrom === undefined && <DomainTag d={c.domain} size={12} className="mc-part mc-domain" />}
      </p>
      {c.task && <p className="mc-task" title={c.task.objective} data-testid="card-task" data-status={c.task.status}>{ended ? <ToneIcon tone="done" unsolved={taskUnsolved(c.task)} size={14} label={`${taskStatusText(c.task.status)}: `} /> : <Icon name="check" size={12} />}{c.task.objective}</p>}
      {c.answerWaits && <p className="mc-task" data-testid="answer-waits" title={c.answerWaits}><Icon name="clock" size={12} />Your answer waits: {c.answerWaits}</p>}
      {lined && <p className="mc-task mc-browsing" data-testid="browsing">{look}<span>{browsing}</span></p>}
      {/* Two lines at most, or none could be read. What it needs is said beside its name, and whole in the tray. */}
      {[c.task, c.answerWaits, browsing, why].filter(Boolean).length < 2 && <p className="mc-last" data-testid="last-message">{why ? why.text : s.lastMessage ?? ''}</p>}
    </Frame>
  );
}

function Task({ c }: { c: Of<'task'> }) {
  const t = c.task, open = useContext(OpenTask);
  // Its answer is in the tray, one tap from here.
  const waits = c.tone === 'needs-you', says = waits ? 'waits for your yes' : taskStatusText(t.status);
  // One that ended is here until the owner has seen that (ended.ts): the shape of how it ended stands alone, with no second check beside it, and from mid-way, where a phone's map
  // is read, with the word for it: «is it done?» needs no tap.
  const ended = taskEnded(t), unsolved = taskUnsolved(t), icon = (size: number) => (ended ? undefined : <Icon name="check" size={size} />);
  return (
    <Frame tone={c.tone} unsolved={unsolved} name={t.objective} says={says} gist={ended && says} open={() => open(t)} testId="task-card" icon={icon(26)} data={{ 'data-status': t.status }}>
      <Head tone={c.tone} unsolved={unsolved} name={t.objective} icon={icon(14)} />
      <p className="mc-meta">{says}{ended && ` ${relTime(t.finishedAt ?? t.updatedAt)}`}, try {t.attempts}/{t.maxAttempts}{!ended && `, due ${relTime(t.deadlineAt)}`}</p>
      {c.domain && <p className="mc-task"><DomainTag d={c.domain} size={12} className="mc-part" /></p>}
      <p className="mc-last">{t.reason && !waits ? taskReasonText(t.reason) : shortPath(t.cwd)}</p>
    </Frame>
  );
}

/** What an objective is for, what is next and what holds it up, and who works on it (H-13). Its near face is four lines at most, all that a card holds. */
function Objective({ c }: { c: Of<'objective'> }) {
  const { next, waits, objective, id } = c.workstream, gist = gistOf(c.workstream);
  useTick(60_000); // the day it waits for becomes «today» by itself
  const of = c.partOf === null ? null : `part of ${c.partOf}`, at = c.workers.join(', ');
  return (
    <Frame tone={c.tone} name={objective} says={[TONE_WORDS[c.tone], c.domain?.name, of, at && `${at} at work`, next && nextText(next.step), waits && waitsText(waits), !next && !waits && gist].filter(Boolean).join('. ')} gist={gist}
      about={[objective, c.domain?.about, of].filter(Boolean).join('\n')} open={() => navigate(workstreamPath(id))} testId="objective-card" icon={<Icon name="target" size={26} />} className="mc-objective" data={{ 'data-workstream': String(id) }}>
      <Head tone={c.tone} name={objective} icon={<Icon name="target" size={14} />} />
      {(c.domain || of || at) && (
        <p className="mc-meta">
          <DomainTag d={c.domain} size={12} className="mc-part" />
          {at && <span className="mc-part"><Icon name="terminal" size={12} /><span>{at}</span></span>}
          {of && <span className="mc-part"><span>{of}</span></span>}
        </p>
      )}
      {next && <p className="mc-task" title={next.step}><Icon name="forward" size={12} /><span>{nextText(next.step)}</span></p>}
      {waits && <p className="mc-task"><Icon name="clock" size={12} /><span>{waitsText(waits)}</span></p>}
      {!next && !waits && <p className="mc-last">{gist}</p>}
    </Frame>
  );
}

function Account({ c }: { c: Of<'account'> }) {
  const a = c.account;
  const lost = useLost() !== null;
  useTick(30_000);
  const refused = accountRefused(a), out = a.status === 'depleted' && !refused, says = usageSaid(a, Date.now()), used = usageNow(a, Date.now()), old = usageOld(a, Date.now()), read = usageRead(a);
  /** `off`: nothing goes on there until the owner acts, so what was read of its usage is not worth a look. */
  const login = a.status === 'needs-login', off = login || refused, gist = off || out || !read ? usageLine(a) : read;
  const where = c.namesake && c.computer ? `on ${c.computer}` : undefined;
  const go = () => navigate('/accounts');
  return (
    <Frame tone={c.tone} name={a.name} says={where ? `${where}, ${says}` : says} gist={!off && where ? `${gist} · ${where}` : gist} where={off ? where : undefined}
      figures={!off && <span className="mc-uses"><UsageFigure label="Week" pct={used.week} old={old} /><UsageFigure label="5 h" pct={used.fiveHours} old={old} /></span>} open={go} testId={`account-card-${a.name}`} className="mc-account" icon={<Icon name="user" size={26} />} data={{ 'data-status': a.status }}>
      <Head tone={c.tone} name={a.name} icon={<Icon name="user" size={14} />}>
        {where && <span className="mc-word mc-where" title={where}>{where}</span>}
        {out ? <span className="mc-flag" title="Out of usage"><Icon name="clock" size={12} />{usageBack(a) && a.depletedUntil ? relTime(a.depletedUntil).replace(/^in /, '') : ''}<span className="sr">out of usage</span></span>
          : c.running > 0 && <span className="mc-flag" title="Sessions on it"><Icon name="terminal" size={12} />{c.running}</span>}
        {/* Beside whose it is there is no room for it, or the name would go: from mid-way, and to who hears it, it is said. */}
        {!off && read && !where && <span className="mc-age" title={`Usage ${read}`}>{read}</span>}
      </Head>
      {login
        ? <div className="mc-acts"><button className="btn btn-primary btn-small" disabled={c.tone === 'unknown' || (lost && !c.login)} onClick={() => (c.login ? navigate(sessionPath(c.login)) : void logInAccount(a.id))} data-testid={`card-login-${a.name}`}><Icon name="login" size={13} /> {c.login ? 'Continue login' : 'Log in'}</button></div>
        : refused ? <p className="mc-last" data-testid="account-refused">{PLAN_ENDED}</p>
        : <div className="meters"><Meter label="Week" pct={used.week} old={old} /><Meter label="5 h" pct={used.fiveHours} old={old} /></div>}
      {!login && c.computer && !where && <span className="sr">on {c.computer}</span>}
    </Frame>
  );
}

function Release({ c }: { c: Of<'release'> }) {
  const { hub, behind, own } = c, r = hub.rollout;
  const done = r?.nodes.filter((n) => n.state === 'done').length ?? 0, all = r?.nodes.filter((n) => n.state !== 'skipped').length ?? 0;
  const says = hub.releasing ? 'releasing' : r?.state === 'running' ? `updating computers ${done}/${all}` : r?.state === 'failed' ? 'a computer stayed back' : behind ? `${behind} behind` : own ? `up to date, ${own} updated by hand` : 'up to date';
  return (
    <Frame tone={c.tone} name="Fleet" says={says} open={() => navigate('/computers')} testId="release-card" icon={<Icon name="fleet" size={28} />}>
      <Head tone={c.tone} name="Fleet" icon={<Icon name="fleet" size={14} />} />
      <p className="mc-meta"><Icon name="git" size={12} /><span className="mono">{hub.release ? hub.release.slice(0, 8) : 'from source'}</span></p>
      <p className="mc-last">{says}</p>
    </Frame>
  );
}

function Plugin({ c }: { c: Of<'plugin'> }) {
  const { plugin, card } = c;
  const lost = useLost() !== null;
  useTick(30_000);
  const size = c.rows === 1 ? 's' : c.rows === 2 ? 'm' : 'l';
  return (
    <Frame tone={c.tone} name={card.title} says={card.headline ?? ''} gist={card.headline} open={() => navigate(cardPath(plugin.id, card.instance, card.id))} testId={`plugin-card-${plugin.id}`} icon={<Glyph icon={card.icon ?? plugin.info?.icon} size={28} />} className={`mc-${size}`}>
      <Head tone={c.tone} name={card.title} icon={<Glyph icon={card.icon ?? plugin.info?.icon} size={14} />}>{card.at && <time className="mc-age" title="When it was read">{relTime(card.at)}</time>}</Head>
      {card.headline && <p className="mc-headline">{card.headline}</p>}
      <div className="mc-body"><Body plugin={plugin} card={{ ...card, size }} where="card" now={new Date()} lost={lost} /></div>
    </Frame>
  );
}

function TroubleCard({ c }: { c: Of<'trouble'> }) {
  const { plugin, instance: i, trouble: t } = c;
  const lost = useLost() !== null;
  return (
    <Frame tone={c.tone} name={i.title} says={t.says} gist={t.says} open={() => navigate(connectionPath(i.id))} testId={`trouble-card-${i.title}`} icon={<Glyph icon={plugin.info?.icon} size={28} />} className="mc-s">
      <Head tone={c.tone} name={i.title} icon={<Glyph icon={plugin.info?.icon} size={14} />} />
      <div className="mc-trouble">
        <p className="mc-last">{t.says}</p>
        {t.fix && <button className={`btn btn-small${c.tone === 'needs-you' ? ' btn-primary' : ''}`} disabled={lost && t.fix !== 'settings'} onClick={() => void mend(i.id, t.fix!)}>{t.label}</button>}
      </div>
    </Frame>
  );
}

function Invite({ c }: { c: Of<'invite'> }) {
  if (c.what === 'plugins') {
    return (
      <div className="mc mc-invite mc-invite-plugins" data-testid="invite-plugins">
        <button className="mc-open" onClick={() => navigate('/plugins')} aria-label="Connect your day: choose what" />
        <b>Connect your day</b>
        <div className="mc-picks">{c.plugins.map((p) => <button key={p.id} className="btn" onClick={() => navigate(connectPath(p.id))} title={p.info?.summary} data-testid={`invite-${p.id}`}><Glyph icon={p.info?.icon} size={20} /><span>{p.info?.title}</span></button>)}</div>
      </div>
    );
  }
  if (c.what === 'computer') return <div className="mc mc-invite" data-testid="invite-computer"><Icon name="computer" size={22} /><b>No computer yet</b></div>;
  const account = c.what === 'account';
  return (
    <button className="mc mc-invite" onClick={() => ui.open(account ? { kind: 'add-account' } : { kind: 'new-session', nodeId: c.node?.id })} disabled={!account && !c.node?.online} data-testid={account ? 'invite-account' : `invite-session-${c.node?.name}`}>
      <Icon name="plus" size={22} /><b>{account ? 'Add a Claude account' : 'New session'}</b>
    </button>
  );
}

export const CardView = memo(function CardView({ card: c }: { card: Card }) {
  // Fleet's own words on a card say the commander's name (`named`): drawn again when she changes, though its card did not.
  useCommander();
  switch (c.kind) {
    case 'session': return <Session c={c} />;
    case 'task': return <Task c={c} />;
    case 'objective': return <Objective c={c} />;
    case 'account': return <Account c={c} />;
    case 'release': return <Release c={c} />;
    case 'plugin': return <Plugin c={c} />;
    case 'trouble': return <TroubleCard c={c} />;
    case 'invite': return <Invite c={c} />;
  }
});
