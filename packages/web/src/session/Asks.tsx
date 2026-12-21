// What a session asks of the owner, above its terminal, each with one-click answers: to trust its folder, another account
// once its own is out of usage, a permission, and what Lysica suggests to tell it. All of it comes by itself, over a page the
// owner is about to tap: so every answer is an AnswerButton (UX.md rule 2).
import { useState } from 'react';
import type { SessionInfo, Suggestion } from '@fleet/protocol';
import { del, errorText, named, post, ui } from '../data/index.ts';
import { AnswerButton, Icon, shortPath, useQuestion, useSteady } from '../kit/index.ts';

export function Asks({ s, online, node, account, others, suggestions, asks }: {
  s: SessionInfo; online: boolean; node: string; account: string; /** How many other accounts its computer has. */ others: number;
  suggestions: Suggestion[]; /** Why nothing can be sent to it now. */ asks: string | null;
}) {
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  return (
    <>
      {online && s.state === 'gate' && s.gate === 'trust' && (
        <div className="banner banner-needs" data-testid="gate-banner">
          <div><Icon name="shield" /> <b>Claude Code asks: do you trust this folder?</b> <code className="name">{shortPath(s.cwd)}</code></div>
          <div className="muted small">Say yes only for code you know. It lets Claude Code read the folder and run its project settings.</div>
          <div className="row gap wrap">
            <AnswerButton answers={s.cwd} className="btn btn-primary" onClick={() => void run(() => post(`${base}/trust`))} data-testid="trust-folder"><Icon name="check" /> Yes, trust this folder</AnswerButton>
            <AnswerButton answers={s.cwd} className="btn" onClick={() => void run(() => del(base))} data-testid="trust-refuse">No, stop the session</AnswerButton>
          </div>
        </div>
      )}
      {online && s.state === 'gate' && s.gate !== 'trust' && (
        <div className="banner banner-needs" data-testid="gate-banner">
          <div><Icon name="login" /> <b>{s.role === 'login' ? 'Finish the login in the terminal below' : 'Claude Code is waiting at a setup screen'}</b></div>
          <div className="muted small">{s.gate === 'login' || s.role === 'login' ? 'Press Enter to pick the subscription login, open the link it shows on any device, then paste the code here.' : 'Answer it in the terminal: click into it and type, or use the keys under it.'}</div>
        </div>
      )}
      {online && (s.state === 'limited' || s.limitHit) && (
        <div className="banner banner-needs" data-testid="limit-banner">
          <div><Icon name="gauge" /> <b>Usage limit reached</b> on account <span className="name">{account}</span>{s.limitHit?.message ? <>: {s.limitHit.message}</> : null}.</div>
          <div className="row gap wrap">
            <AnswerButton answers={s.accountId} className="btn btn-primary" disabled={others === 0} onClick={() => void run(() => post(`${base}/handoff`, {}))} data-testid="limit-handoff"><Icon name="swap" /> Switch to another account and continue</AnswerButton>
            {others === 0 && <span className="muted small">No other account on {node} yet. Add one in Claude accounts.</span>}
          </div>
        </div>
      )}
      <PermissionPanel key={s.id} s={online && s.state === 'awaiting-permission' ? s : null} />
      <Suggestions key={`${s.id} suggestions`} all={suggestions} asks={asks} />
    </>
  );
}

async function run(fn: () => Promise<unknown>): Promise<void> {
  try { await fn(); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
}

/** `s`: the session while it asks and its computer is there. */
function PermissionPanel({ s }: { s: SessionInfo | null }) {
  const q = useQuestion(s);
  if (!q) return null;
  return (
    <div className={`banner banner-needs${q.gone ? ' gone' : ''}`} data-testid={q.gone ? undefined : 'permission-panel'}>
      <div><Icon name="alert" /> <b>Claude wants permission</b>{q.asked ? <>: <code>{q.asked.tool}</code></> : null}</div>
      {q.asked?.summary && <p className="asked-for">{q.asked.summary}</p>}
      <div className="row gap wrap">
        <AnswerButton className="btn btn-primary" {...q.press(1)} data-testid="perm-1"><Icon name="check" /> Approve</AnswerButton>
        <AnswerButton className="btn" {...q.press(2)} data-testid="perm-2">Approve and stop asking</AnswerButton>
        <AnswerButton className="btn btn-danger" {...q.press(3)} data-testid="perm-3">Deny</AnswerButton>
      </div>
    </div>
  );
}

function Suggestions({ all, asks }: { all: Suggestion[]; asks: string | null }) {
  // One that was answered stays its moment, as a card of the tray does, before the next moves up.
  const rows = useSteady(all, (x) => String(x.id), Infinity);
  if (!rows.length) return null;
  return (
    <div className="card suggestions">
      <h3><Icon name="bot" /> {named('Lysica suggests')}</h3>
      {rows.map(({ key, item, gone }) => <SuggestionRow key={key} id={item.id} text={item.text} sending={item.status === 'sending'} gone={gone} asks={asks} />)}
    </div>
  );
}

function SuggestionRow({ id, text, sending, gone, asks }: { id: number; text: string; sending: boolean; gone: boolean; /** Why it cannot be sent now. */ asks: string | null }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (what: 'accept' | 'dismiss') => {
    setError(null);
    setBusy(true);
    try { await post(`/api/suggestions/${id}/${what}`); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const off = busy || sending || gone;
  return (
    <div className={`suggestion${gone ? ' gone' : ''}`} data-testid={gone ? undefined : 'suggestion'}>
      <pre>{text}</pre>
      <div className="row gap">
        <AnswerButton answers={text} className="btn btn-primary btn-small" disabled={off || asks !== null} title={asks ?? undefined} onClick={() => void act('accept')} data-testid="suggestion-accept"><Icon name="send" size={13} /> {sending ? 'Sending…' : 'Send it'}</AnswerButton>
        <AnswerButton answers={text} className="btn btn-small" disabled={off} onClick={() => void act('dismiss')} data-testid="suggestion-dismiss">Dismiss</AnswerButton>
      </div>
      {error && <div className="error">{error}</div>}
    </div>
  );
}
