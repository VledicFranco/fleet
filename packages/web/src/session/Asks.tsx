// What a session asks of the owner, above its terminal, each with one-click answers: its decision cards (the tray's), to
// trust its folder, another account once its own is out of usage, a permission, and what Lysica suggests to tell it. All of
// it comes by itself, over a page the owner is about to tap: so every answer is an AnswerButton (UX.md rule 2). While the hub
// is out of reach none can be given: what is shown is old, and an answer would not arrive.
import { useEffect, useRef, useState } from 'react';
import type { RpcResults, SessionInfo, Suggestion } from '@fleet/protocol';
import { del, errorText, give, MOVES_MS, named, notCounted, post, stillAsked, ui, type StillAsked } from '../data/index.ts';
import { AskedHere } from '../decisions/index.ts';
import { AnswerButton, asksItsFolder, CHOOSE_THERE, DISMISS, gateIcon, Icon, navigate, planRefused, sessionPath, shortPath, TrustButton, useLost, useQuestion, useSteady, YES_MS, type Stuck } from '../kit/index.ts';
import { LoginLink } from './LoginLink.tsx';

export function Asks({ s, online, node, account, stuck, suggestions, asks, link: shown = null, terminal = true, onTerminal }: {
  s: SessionInfo; online: boolean; node: string; account: string; /** Out of usage, what helps while no other account can take it on; null while one can. */ stuck: Stuck | null;
  suggestions: Suggestion[]; /** Why nothing can be sent to it now. */ asks: string | null;
  /** The page a login asks to open, as its terminal shows it. */ link?: string | null; /** Its terminal is what stands under this, not its chat nor its browser. */ terminal?: boolean; /** To its terminal, where a question with answers of its own is answered. */ onTerminal: () => void;
}) {
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  const lost = useLost() !== null;
  // Only while Claude Code itself stands at its login: what a terminal shows at any other time is only text.
  const link = online && s.role === 'login' && s.state === 'gate' && s.gate === 'login' ? shown : null;
  const setup = useRef<HTMLDivElement>(null), brought = useRef<string | null>(null);
  // On a phone the key that brought it is under the terminal, and its buttons come above that. Once: the terminal may be drawn again.
  useEffect(() => { if (link && brought.current !== link) { brought.current = link; setup.current?.scrollIntoView({ block: 'nearest' }); } }, [link]);
  return (
    <>
      <AskedHere session={s.id} />
      {online && asksItsFolder(s) && (
        <div className="banner banner-needs" data-testid="gate-banner">
          <div><Icon name="shield" /> <span className="grow min0"><b>Claude Code asks: do you trust this folder?</b> <code>{shortPath(s.cwd)}</code></span></div>
          <div className="muted small">Say yes only for code you know. It lets Claude Code read the folder and run its project settings.</div>
          <div className="answers">
            <TrustButton key={s.id} answers={s.cwd} className="btn btn-primary" disabled={lost} yes={() => give(`${base}/trust`)} failed={(e) => notCounted(e, stillAsked.trust(s), YES_MS)} data-testid="trust-folder"><Icon name="check" /> Trust folder</TrustButton>
            <AnswerButton answers={s.cwd} className="btn" disabled={lost} onClick={() => void run(() => del(base), stillAsked.trust(s))} data-testid="trust-refuse">Stop the session</AnswerButton>
          </div>
        </div>
      )}
      {online && s.state === 'gate' && !asksItsFolder(s) && (
        <div ref={setup} className="banner banner-needs" data-testid="gate-banner">
          <div><Icon name={gateIcon(s)} /> <b className="grow min0">{s.role === 'login' ? 'Finish the login in the terminal below' : s.gate === 'trust' ? 'Claude Code asks whether to trust another folder' : s.gate === 'other' ? 'Claude Code asks something in its terminal' : 'Claude Code is waiting at a setup screen'}</b></div>
          <div className="muted small">{link ? 'Open the page on any device, log in there, then paste the code it gives you here.' : !terminal ? 'Only its terminal can answer that.' : s.gate === 'login' || s.role === 'login' ? 'Press Enter to pick the subscription login, open the link it shows on any device, then paste the code here.' : 'Answer it in the terminal: click into it and type, or use the keys under it.'}</div>
          {link && <LoginLink href={link} />}
          {!terminal && <div className="answers"><AnswerButton answers={`${s.id} ${s.gate}`} className="btn btn-primary" onClick={onTerminal} data-testid="gate-terminal"><Icon name="terminal" /> Open the terminal</AnswerButton></div>}
        </div>
      )}
      {online && (s.state === 'limited' || s.limitHit) && (
        <div className="banner banner-needs" data-testid="limit-banner">
          <div><Icon name="gauge" /> <b>{planRefused(s.limitHit?.message) ? 'Plan ended or unpaid' : 'Usage limit reached'}</b> on account {account}{s.limitHit?.message ? <>: {s.limitHit.message}</> : null}.</div>
          {stuck && <span className="small" data-testid="limit-stuck">{stuck.says}</span>}
          {(!stuck || stuck.logIn) && <div className="row gap wrap">
            {!stuck && <AnswerButton answers={s.accountId} className="btn btn-primary" disabled={lost} onClick={() => void run(() => give(`${base}/handoff`), stillAsked.account(s), MOVES_MS)} data-testid="limit-handoff"><Icon name="swap" /> Switch to another account and continue</AnswerButton>}
            {stuck?.logIn && <AnswerButton answers={stuck.logIn.id} className="btn btn-primary" disabled={lost} onClick={() => void logIn(stuck.logIn!)} data-testid="limit-login"><Icon name="login" /> Log in to {stuck.logIn.name}</AnswerButton>}
          </div>}
        </div>
      )}
      <PermissionPanel key={s.id} s={online && s.state === 'awaiting-permission' ? s : null} onTerminal={onTerminal} />
      <Suggestions key={`${s.id} suggestions`} all={suggestions} asks={asks} lost={lost} />
    </>
  );
}

async function run(fn: () => Promise<unknown>, asked: StillAsked, within?: number): Promise<void> {
  try { await fn(); } catch (e) { await notCounted(e, asked, within); }
}
/** A login is no answer: one that did not open says that. */
async function logIn(to: { id: string; name: string }): Promise<void> {
  try { navigate(sessionPath((await post<SessionInfo>(`/api/accounts/${encodeURIComponent(to.id)}/login`)).id)); } catch (e) { ui.toast('err', `«Log in to ${to.name}» did not work`, errorText(e)); }
}

/** `s`: the session while it asks and its computer is there. */
function PermissionPanel({ s, onTerminal }: { s: SessionInfo | null; onTerminal: () => void }) {
  const q = useQuestion(s);
  if (!q) return null;
  return (
    <div className={`banner banner-needs permission${q.gone ? ' gone' : ''}`} data-testid={q.gone ? undefined : 'permission-panel'}>
      <div><Icon name="alert" /> <span className="grow min0"><b>{q.chooses ? 'Claude asks you to choose' : 'Claude wants permission'}</b>{q.asked?.tool && <> for <code>{q.asked.tool}</code></>}</span></div>
      {q.asked?.summary && <p className={q.asked.className} data-testid="perm-asked">{q.asked.summary}</p>}
      {q.asked?.lasting && <p className="asked-lasting" data-testid="perm-lasting"><Icon name="shield" size={13} />{q.asked.lasting}</p>}
      {q.chooses && <div className="muted small">{CHOOSE_THERE}</div>}
      {q.chooses ? <div className="answers">
        <AnswerButton answers={q.key} className="btn btn-primary" disabled={q.gone} onClick={onTerminal} data-testid="perm-terminal"><Icon name="terminal" /> Open the terminal</AnswerButton>
        <AnswerButton className="btn" {...q.press(3)} data-testid="perm-dismiss">{DISMISS}</AnswerButton>
      </div> : <div className="answers">
        <AnswerButton className="btn btn-primary" {...q.press(1)} data-testid="perm-1"><Icon name="check" /> Approve</AnswerButton>
        <AnswerButton className="btn btn-danger" {...q.press(3)} data-testid="perm-3">Deny</AnswerButton>
        <AnswerButton className="btn" {...q.press(2)} data-testid="perm-2">Approve and stop asking</AnswerButton>
      </div>}
    </div>
  );
}

function Suggestions({ all, asks, lost }: { all: Suggestion[]; asks: string | null; lost: boolean }) {
  // One that was answered stays its moment, as a card of the tray does, before the next moves up.
  const rows = useSteady(all, (x) => String(x.id), Infinity);
  if (!rows.length) return null;
  return (
    <div className="card">
      <h3><Icon name="bot" /> {named('Lysica suggests')}</h3>
      {rows.map(({ key, item, gone }) => <SuggestionRow key={key} id={item.id} text={item.text} sending={item.status === 'sending'} gone={gone} asks={asks} lost={lost} />)}
    </div>
  );
}

function SuggestionRow({ id, text, sending, gone, asks, lost }: { id: number; text: string; sending: boolean; gone: boolean; /** Why it cannot be sent now. */ asks: string | null; lost: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (what: 'accept' | 'dismiss') => {
    setError(null);
    setBusy(true);
    try {
      const { reason } = await give<Partial<RpcResults['session.submit']>>(`/api/suggestions/${id}/${what}`);
      if (reason) ui.toast('warn', 'Nothing says that it was sent', reason); // this card is gone by now: somebody typed behind it (F12)
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const off = busy || sending || gone || lost;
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
