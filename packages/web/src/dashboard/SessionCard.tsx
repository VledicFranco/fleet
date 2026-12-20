// One session in the list view: its state, where it runs, its last answer and a live preview of its terminal.
import type { SessionInfo } from '@fleet/protocol';
import { errorText, post, ui } from '../data/index.ts';
import { attention, Icon, navigate, relTime, sessionFolder, StateBadge } from '../kit/index.ts';

export function SessionCard({ s, node, account, suggestions, index }: { s: SessionInfo; node: string | null; account: string; suggestions: number; index: number }) {
  const open = () => navigate(`/session/${encodeURIComponent(s.id)}`);
  const why = attention(s, suggestions);
  const forget = async () => {
    try { await post(`/api/sessions/${encodeURIComponent(s.id)}/forget`); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
  };
  return (
    <div className={`card session-card role-${s.role} st-${s.state}${why ? ' wants' : ''}`} style={{ ['--i' as string]: index }} data-testid={`session-card-${s.name}`}
      onClick={open} role="link" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <div className="row between">
        <b className="ellipsis session-title">{s.role === 'supervisor' && <Icon name="bot" />}{s.name}</b>
        <span className="row gap">
          {suggestions > 0 && <span className="badge badge-warn" data-testid="suggestion-count">{suggestions}</span>}
          <StateBadge state={s.state} gate={s.gate} />
        </span>
      </div>
      <div className="meta">
        <span title={s.cwd}><Icon name="folder" size={13} />{sessionFolder(s)}</span>
        <span><Icon name="user" size={13} />{account}</span>
        {node && <span><Icon name="computer" size={13} />{node}</span>}
        {s.model && <span>{s.model}</span>}
        <span className="grow" />
        <span className="muted">{relTime(s.updatedAt)}</span>
      </div>
      {s.lastMessage && <div className="last-message" data-testid="last-message">{s.lastMessage}</div>}
      {s.preview && s.state !== 'exited' && <pre className="preview">{s.preview}</pre>}
      {s.state === 'exited' && (
        <div className="row gap">
          <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); void forget(); }}><Icon name="trash" size={13} /> Remove from list</button>
        </div>
      )}
    </div>
  );
}
