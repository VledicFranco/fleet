// One session in the list: its state, where it runs, its last answer and a live preview of its terminal.
import type { SessionInfo } from '@fleet/protocol';
import { errorText, named, ui } from '../data/index.ts';
import { attention, DomainTag, forgetSession, Icon, navigate, relTime, removeTitle, sessionAbout, sessionFolder, sessionPath, SessionTakes, StateBadge, type DomainShown } from '../kit/index.ts';

export function SessionRow({ s, online, node, account, domain, suggestions, asks = null }: { s: SessionInfo; online: boolean; node: string | null; account: string; domain: DomainShown | null; suggestions: number; /** What it asks by a decision card (H-9). */ asks?: string | null }) {
  const open = () => navigate(sessionPath(s.id));
  const forget = async () => {
    try { await forgetSession(s.id); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
  };
  return (
    <article className={`card session-row st-${s.state}${attention(s, suggestions, online, asks) ? ' wants' : ''}`} data-testid={`session-row-${s.name}`}>
      <button className="row-open" onClick={open} aria-label={`Open ${s.name}`} title={sessionAbout(s, account, domain)} />
      <div className="row between gap top">
        <b className="name session-title">{s.role === 'supervisor' && <Icon name="bot" />}{s.name}</b>
        <span className="row gap">
          {suggestions > 0 && <span className="badge badge-warn">{suggestions}<span className="sr">{named(' suggestions from Lysica')}</span></span>}
          <StateBadge s={s} suggestions={suggestions} online={online} asks={asks} />
        </span>
      </div>
      <div className="meta">
        <span className="name"><Icon name="folder" size={13} />{sessionFolder(s)}</span>
        <span className="name"><Icon name="user" size={13} />{account}</span>
        <DomainTag d={domain} className="name" />
        {node && <span><Icon name="computer" size={13} />{node}</span>}
        {s.model && <span>{s.model}</span>}
        {s.state !== 'exited' && <SessionTakes id={s.id} />}
        <span className="grow" />
        <span className="muted">{relTime(s.updatedAt)}</span>
      </div>
      {s.lastMessage && <div className="last-message" data-testid="last-message">{s.lastMessage}</div>}
      {s.preview && s.state !== 'exited' && <pre className="preview">{s.preview}</pre>}
      {s.state === 'exited' && <div className="row gap row-acts"><button className="btn btn-small" onClick={() => void forget()} title={removeTitle(s)}><Icon name="trash" size={13} /> Remove from list</button></div>}
    </article>
  );
}
