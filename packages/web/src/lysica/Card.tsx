// Lysica on the fleet page (ADR-008): the commander at the head of her fleet, always there. What she is doing, her
// last words, and one line to give her an order without leaving the page (it opens her page, where the reply arrives).
// While she is not running it says what the hub's keeper is doing, with "Try now" when it is stuck; at her folder
// question, "Let her in" is one click (UX.md: trust is one click). Her face is on the card, or at the centre of the
// live map when the page shows it (`LysicaFace`): never twice.
import { useState } from 'react';
import { errorText, lysicaApi, ui } from '../data/index.ts';
import { Icon, TRUST_COVERS, accountLabel, burst, navigate, useFleet } from '../kit/index.ts';
import { Portrait } from './Avatar.tsx';
import { herStatus } from './her.ts';
import { useLysica, useManifest } from './useLysica.ts';

/** Her last reply as one plain line: no markdown, no pictures. */
const plain = (t: string): string => t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();

function useHer() {
  const { s, status } = useLysica();
  return { s, status, st: herStatus(s, { keeper: status?.keeper ?? null, hour: new Date().getHours() }) };
}

/** Her face, name and state in a few words: the centre of the live map. One click opens her page. */
export function LysicaFace({ size = 72 }: { size?: number }) {
  const manifest = useManifest();
  const { st } = useHer();
  return (
    <button className={`lys-face tone-${st.tone}`} onClick={() => navigate('/lysica')} title={`Lysica: ${st.text}`} aria-label={`Lysica: ${st.text}. Open her page`}
      data-testid="lys-face">
      <Portrait manifest={manifest} size={size} mood={st.tone === 'busy' ? 'thinking' : 'happy'} />
      <span className="map-lysica-name">Lysica</span>
      <small data-testid="lys-face-status">{st.text}</small>
    </button>
  );
}

export function LysicaCard({ face = true }: { face?: boolean }) {
  const fleet = useFleet();
  const manifest = useManifest();
  const { s, status, st } = useHer();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const node = fleet.nodes.find((n) => n.id === s?.nodeId);
  const account = fleet.accounts.find((a) => a.id === s?.accountId);
  const canTalk = !!s && s.state !== 'gate' && s.state !== 'limited' && s.state !== 'spawning';
  const last = s?.lastMessage ? plain(s.lastMessage) : '';

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!s || !t) return;
    setBusy(true);
    try {
      await lysicaApi.say(s.id, t);
      setText('');
      navigate('/lysica');
    } catch (err) { ui.toast('err', 'She did not get that', errorText(err)); } finally { setBusy(false); }
  };
  const run = (fn: () => Promise<unknown>) => { setBusy(true); void fn().then(() => burst(), (err) => ui.toast('err', errorText(err))).finally(() => setBusy(false)); };

  return (
    <section className={`card lys-card tone-${st.tone}`} data-testid="lys-card" data-state={s?.state ?? 'asleep'}>
      {face && (
        <button className="lys-card-face" onClick={() => navigate('/lysica')} aria-label="Open Lysica's page">
          <Portrait manifest={manifest} size={64} mood={st.tone === 'busy' ? 'thinking' : 'happy'} />
        </button>
      )}
      <div className="lys-card-body">
        <div className="lys-card-head">
          <h2><a href="#/lysica" data-testid="lys-card-open">Lysica</a></h2>
          <span className={`lys-status tone-${st.tone}`} role="status" data-testid="lys-card-status"><i className="dot" />{st.text}</span>
          {s && <span className="muted small">on {node?.name ?? 'a computer'} · {accountLabel(account, 'an account')}</span>}
        </div>
        {last && <p className="lys-card-last" data-testid="lys-card-last" title={last}>“{last}”</p>}
        {s?.state === 'gate' && s.gate === 'trust' && (
          <div className="row gap wrap">
            <span className="small">She asks to enter her base camp, <code>{s.cwd}</code>. {TRUST_COVERS}</span>
            <button className="btn btn-primary btn-small" disabled={busy} onClick={() => run(() => lysicaApi.trust(s.id))} data-testid="lys-card-trust"><Icon name="shield" size={14} /> Let her in</button>
          </div>
        )}
        {!s && (status?.keeper.state === 'waiting' || status?.keeper.state === 'asleep') && (
          <div className="row gap wrap">
            {status.keeper.lastError && <span className="muted small">{status.keeper.lastError}</span>}
            <button className="btn btn-small" disabled={busy} onClick={() => run(() => lysicaApi.wake())} data-testid="lys-card-wake"><Icon name="sparkles" size={14} /> {status.keeper.state === 'asleep' ? 'Wake her' : 'Try now'}</button>
          </div>
        )}
        <form className="lys-card-ask" onSubmit={(e) => void send(e)}>
          <input value={text} onChange={(e) => setText(e.target.value)} disabled={!canTalk || busy} aria-label="Give Lysica an order"
            placeholder={canTalk ? 'Ask Lysica to start, check or fix something…' : 'She can take orders once she is ready'} data-testid="lys-card-input" />
          <button className="btn btn-primary" type="submit" disabled={!canTalk || busy || !text.trim()} data-testid="lys-card-send"><Icon name="send" size={15} /> Send</button>
        </form>
      </div>
    </section>
  );
}
