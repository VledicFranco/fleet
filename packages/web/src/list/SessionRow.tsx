// One session in the list: its state, where it runs, what it wants of the owner or else its last answer, and a live preview
// of its terminal once there is something to see there.
import type { SessionInfo } from '@fleet/protocol';
import { errorText, ui } from '../data/index.ts';
import { attention, DomainTag, forgetSession, Icon, navigate, relTime, removeTitle, sessionAbout, sessionFolder, sessionPath, SessionTakes, StateBadge, type DomainShown } from '../kit/index.ts';

/** Idle, and nothing was sent to it yet: its terminal shows how Claude Code starts, and at most what somebody has half typed there. One whose first task did not go in, or may still stand in its box, is none. */
const unused = (s: SessionInfo): boolean => s.state === 'idle' && !s.lastPrompt && !s.lastMessage && !s.firstPrompt;

export function SessionRow({ s, online, node, account, domain, suggestions, asks = null }: { s: SessionInfo; online: boolean; node: string | null; account: string; domain: DomainShown | null; suggestions: number; /** What it asks by a decision card (H-9). */ asks?: string | null }) {
  const open = () => navigate(sessionPath(s.id));
  const why = attention(s, suggestions, online, asks);
  const forget = async () => {
    try { await forgetSession(s.id); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
  };
  return (
    <article className={`card session-row st-${s.state}${why ? ' wants' : ''}`} data-testid={`session-row-${s.name}`}>
      <button className="row-open" onClick={open} aria-label={`Open ${s.name}`} title={sessionAbout(s, account, domain)} />
      <div className="row between gap top">
        <b className="name session-title">{s.role === 'supervisor' && <Icon name="bot" />}{s.name}</b>
        <StateBadge s={s} suggestions={suggestions} online={online} asks={asks} />
      </div>
      <div className="meta">
        <span className="name"><Icon name="folder" size={13} />{sessionFolder(s)}</span>
        <span className="name"><Icon name="user" size={13} />{account}</span>
        <DomainTag d={domain} className="name" />
        {node && <span><Icon name="computer" size={13} />{node}</span>}
        {s.model && <span>{s.model}</span>}
        <span className="meta-last">
          {s.state !== 'exited' && <SessionTakes id={s.id} />}
          <span className="grow" />
          <span className="muted">{relTime(s.updatedAt)}</span>
        </span>
      </div>
      {why ? <div className="last-message" data-testid="row-wants">{why.text}</div> : s.lastMessage && <div className="last-message" data-testid="last-message">{s.lastMessage}</div>}
      {s.preview && s.state !== 'exited' && !unused(s) && <pre className="preview">{s.preview}</pre>}
      {s.state === 'exited' && <div className="row gap row-acts"><button className="btn btn-small" onClick={() => void forget()} title={removeTitle(s)}><Icon name="trash" size={13} /> Remove from list</button></div>}
    </article>
  );
}
