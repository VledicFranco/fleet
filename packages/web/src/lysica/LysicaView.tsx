// Lysica's page (ADR-005): she stands on the left under her moon, alive (mood, blinks, voice), with what she is doing,
// her legion of workers and the owner's switches; the conversation, her studio and her sticker book are on the right.
// She is a Claude Code session (role supervisor, name Lysica) on one of the owner's accounts; this page talks to her
// through that session's prompt route and reads her through its hook events. When she is not running, it offers to
// wake her.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { errorText, lysicaApi, ui, useLocal, type LysicaManifest, type LysicaStatus } from '../data/index.ts';
import { Icon, StateBadge, accountLabel, burst, navigate, useFleet, useTick } from '../kit/index.ts';
import { Avatar, artUrl, usePreload } from './Avatar.tsx';
import { lastReplyId, sameMessage, speechChunks, speechText, threadFrom } from './chat.ts';
import { Composer } from './Composer.tsx';
import { DRIVE_ALL_TITLE, herSession, markSeen, strandedLysica } from './her.ts';
import { StickerBook, Studio } from './Gallery.tsx';
import { isNight, moodFor } from './mood.ts';
import { Thread } from './Thread.tsx';
import { Recorder, Speaker } from './voice.ts';

const speaker = new Speaker((t) => lysicaApi.speech(t));
const recorder = new Recorder();

function useManifest(): LysicaManifest | null {
  const [m, setM] = useState<LysicaManifest | null>(null);
  useEffect(() => { void lysicaApi.manifest().then(setM); }, []);
  return m;
}

export function LysicaView() {
  const fleet = useFleet();
  const manifest = useManifest();
  usePreload(manifest);
  useTick(1000);
  const [status, setStatus] = useState<LysicaStatus | null>(null);
  const [history, setHistory] = useState<FleetEvent[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [tab, setTab] = useState<'chat' | 'studio' | 'stickers'>('chat');
  const [voiceOn, setVoiceOn] = useLocal('lysica.voice', true);
  const [lastTouch, setLastTouch] = useState(Date.now());
  const speaking = useSyncExternalStore(speaker.subscribe, speaker.getSpeaking);
  const voiceError = useSyncExternalStore(speaker.subscribe, speaker.getError);
  const recording = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  const s = herSession(fleet.sessions, fleet.nodes);
  const sid = s?.id ?? null;

  const refresh = useCallback(() => lysicaApi.status().then(setStatus).catch(() => undefined), []);
  useEffect(() => { void refresh(); }, [refresh, sid]);
  useEffect(() => {
    setHistory([]);
    setLoadedFor(null);
    if (sid) void lysicaApi.events(sid).then(setHistory).catch(() => undefined).finally(() => setLoadedFor(sid));
  }, [sid]);
  useEffect(() => () => { speaker.stop(); recorder.cancel(); }, []);

  const items = useMemo(() => threadFrom([...history, ...fleet.events.filter((e) => e.sessionId === sid)]), [history, fleet.events, sid]);
  // A message shows as "sending…" until her session says it received it.
  useEffect(() => {
    if (!pending.length) return;
    const got = items.filter((i) => i.kind === 'you').map((i) => i.text);
    setPending((p) => p.filter((t) => !got.some((g) => sameMessage(t, g))));
  }, [items]);

  // She speaks each new reply (never the ones that were there when her history loaded).
  const spoken = useRef<{ sid: string; id: number } | null>(null);
  const lastId = lastReplyId(items);
  useEffect(() => { markSeen(lastId); }, [lastId]);
  useEffect(() => {
    if (!sid || loadedFor !== sid) return;
    if (spoken.current?.sid !== sid) { spoken.current = { sid, id: lastId }; return; }
    if (lastId <= spoken.current.id) return;
    spoken.current = { sid, id: lastId };
    const reply = items.find((i) => i.id === lastId);
    if (reply?.kind === 'her') {
      if (/\b(done|finished|shipped|listo|terminad)/i.test(reply.text)) burst();
      if (voiceOn && status?.gemini) void speaker.say(speechChunks(speechText(reply.text)));
    }
  }, [lastId, loadedFor, sid]);

  const lastHer = [...items].reverse().find((i) => i.kind === 'her');
  const turnStart = [...items].reverse().find((i) => i.kind === 'you')?.id ?? 0;
  const commanding = items.some((i) => i.kind === 'act' && i.id > turnStart && /^fleet_(spawn|send_prompt|wait|kill|handoff|answer_permission|interrupt)$/.test(i.tool));
  const now = Date.now();
  const mood = moodFor({
    state: s?.state ?? null, recording, speaking, commanding,
    lastReply: lastHer?.kind === 'her' ? lastHer.text : null, lastReplyAt: lastHer ? Date.parse(lastHer.at) : null,
    lastInteractionAt: lastTouch, now, hour: new Date(now).getHours(),
  });

  const say = async (text: string) => {
    if (!sid) return;
    speaker.unlock();
    speaker.stop();
    setLastTouch(Date.now());
    setPending((p) => [...p, text]);
    try {
      const r = await lysicaApi.say(sid, text);
      if (r.accepted === false) ui.toast('warn', 'She did not pick that up', 'She may be busy or waiting on a question; try again in a moment.');
    } catch (e) { setPending((p) => p.filter((x) => x !== text)); throw e; }
  };
  const fail = (e: string) => ui.toast('err', e);
  const workers = fleet.sessions.filter((x) => x.role === 'worker' && x.state !== 'exited');
  const account = fleet.accounts.find((a) => a.id === s?.accountId);
  const node = fleet.nodes.find((n) => n.id === s?.nodeId);
  const busy = s?.state === 'busy' || s?.state === 'spawning';

  return (
    <div className={`lys${isNight(new Date().getHours()) ? ' night' : ''}`} data-testid="lysica-view" onPointerDown={() => { setLastTouch(Date.now()); speaker.unlock(); }} onKeyDown={() => speaker.unlock()}>
      <section className="lys-stage" aria-label="Lysica">
        <div className="lys-sky" aria-hidden="true"><i className="lys-moon" /><i className="lys-stars" /><i className="lys-stars lys-stars-2" /></div>
        <Avatar manifest={manifest} mood={mood} speaker={speaker} recorder={recorder} size={320} testId="lys-avatar" />
        <div className="lys-name"><h1>Lysica</h1><span>Commander of your fleet</span></div>
        {s ? <StatusLine s={s} commanding={commanding} speaking={speaking} recording={recording} /> : <p className="lys-status">Resting under the moon</p>}
        {s && (
          <div className="lys-controls">
            <button className={`pill${voiceOn ? ' on' : ''}`} onClick={() => { speaker.unlock(); if (voiceOn) speaker.stop(); setVoiceOn(!voiceOn); }} disabled={!status?.gemini}
              title={status?.gemini ? 'Read her replies aloud' : 'Her voice needs GEMINI_API_KEY on the hub'} data-testid="lys-voice">
              <Icon name={voiceOn ? 'activity' : 'stop'} /> Voice {voiceOn ? 'on' : 'off'}
            </button>
            {speaking && <button className="pill" onClick={() => speaker.stop()} data-testid="lys-hush">Hush</button>}
            <button className="pill" onClick={() => navigate(`/session/${s.id}`)} title="Her own terminal"><Icon name="terminal" /> Terminal</button>
          </div>
        )}
        {(s || status?.driveAll) && (
          <label className="switch-row lys-drive" title={DRIVE_ALL_TITLE}>
            <input type="checkbox" checked={!!status?.driveAll} onChange={async (e) => {
              // Optimistic: the switch moves under the owner's finger; the hub's answer (or an error) settles it.
              const want = e.target.checked;
              const drive = (v: boolean) => setStatus((st) => (st ? { ...st, driveAll: v } : st));
              drive(want);
              try { drive((await lysicaApi.setDrive(want)).driveAll); } catch (err) { drive(!want); fail(errorText(err)); }
            }} data-testid="lys-drive" />
            <span><b>Lysica drives every worker</b><small className="muted">{status?.driveAll
              ? 'On: she, and any supervisor you start, can prompt, answer, type in, stop, kill and move any worker.'
              : 'Off: her prompts to workers wait for your approval.'}</small></span>
          </label>
        )}
        {voiceOn && voiceError && <p className="lys-host small lys-voice-hint" data-testid="lys-voice-hint">{voiceError}</p>}
        {s && <p className="lys-host muted small">on {node?.name ?? 'a computer'} · {accountLabel(account, 'an account')}{s.model ? ` · ${s.model}` : ''}</p>}
        {workers.length > 0 && (
          <div className="lys-legion" data-testid="lys-legion">
            <h3><Icon name="bot" /> Her legion <span className="count">{workers.length}</span></h3>
            {workers.slice(0, 8).map((w) => (
              <a key={w.id} href={`#/session/${encodeURIComponent(w.id)}`} className="lys-worker"><span className="ellipsis">{w.name}</span><StateBadge state={w.state} gate={w.gate} /></a>
            ))}
          </div>
        )}
      </section>

      <section className="lys-panel">
        {!s ? <Wake manifest={manifest} onWoke={() => void refresh()} /> : (
          <>
            <nav className="lys-tabs" role="tablist">
              {(['chat', 'studio', 'stickers'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} data-testid={`lys-tab-${t}`}>
                  {t === 'chat' ? 'Conversation' : t === 'studio' ? 'Studio' : 'Stickers'}
                </button>
              ))}
            </nav>
            {s.state === 'gate' && (
              <div className="callout lys-gate" data-testid="lys-gate">
                <Icon name="shield" />
                {s.gate === 'trust'
                  ? <><span>She is waiting at Claude Code's folder check for her base camp, <code>{s.cwd}</code>.</span>
                    <button className="btn btn-primary btn-small" onClick={() => void lysicaApi.trust(s.id).catch((e) => fail(errorText(e)))} data-testid="lys-trust">Let her in</button></>
                  : <><span>She needs you in her terminal ({s.gate ?? 'a question'}).</span>
                    <button className="btn btn-small" onClick={() => navigate(`/session/${s.id}`)}>Open her terminal</button></>}
              </div>
            )}
            {tab === 'chat' && <Thread items={items} pending={pending} session={s} manifest={manifest} onAnswer={(c) => void lysicaApi.answer(s.id, c).catch((e) => fail(errorText(e)))} />}
            {tab === 'studio' && <Studio gemini={!!status?.gemini} onError={fail} />}
            {tab === 'stickers' && <StickerBook manifest={manifest} onSend={(t) => { setTab('chat'); void say(t).catch((e) => fail(errorText(e))); }} />}
            {tab === 'chat' && (
              <Composer onSend={say} onStop={() => void lysicaApi.interrupt(s.id).catch((e) => fail(errorText(e)))} busy={busy} disabled={s.state === 'gate' || s.state === 'limited'}
                voice={!!status?.gemini} recorder={recorder} manifest={manifest} onError={fail} />
            )}
          </>
        )}
      </section>
    </div>
  );
}

function StatusLine({ s, commanding, speaking, recording }: { s: SessionInfo; commanding: boolean; speaking: boolean; recording: boolean }) {
  const [text, tone] = recording ? ['Listening to you', 'listen']
    : speaking ? ['Speaking', 'speak']
    : s.state === 'busy' ? [commanding ? 'Commanding the fleet' : 'Thinking', 'busy']
    : s.state === 'spawning' ? ['Waking up', 'busy']
    : s.state === 'awaiting-permission' ? ['Waiting for your permission', 'warn']
    : s.state === 'gate' ? ['Needs you in her terminal', 'warn']
    : s.state === 'limited' ? ['Out of usage: moving to another account', 'warn']
    : [isNight(new Date().getHours()) ? 'Keeping watch under the moon' : 'Ready for orders', 'ok'];
  return <p className={`lys-status tone-${tone}`} data-testid="lys-status" data-state={s.state}><i className="dot" />{text}</p>;
}

function Wake({ manifest, onWoke }: { manifest: LysicaManifest | null; onWoke: () => void }) {
  const fleet = useFleet();
  const online = fleet.nodes.filter((n) => n.online);
  const [nodeId, setNodeId] = useLocal<string>('lysica.node', '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = online.find((n) => n.id === nodeId)?.id ?? online[0]?.id;
  // A Lysica on a computer that dropped off comes back when it reconnects: waking another is a choice, not a click.
  const stranded = strandedLysica(fleet.sessions, fleet.nodes);
  const [another, setAnother] = useState(false);
  const wake = async () => {
    if (stranded && !another) { setAnother(true); return; }
    setBusy(true);
    setError(null);
    try { await lysicaApi.wake({ nodeId: chosen }); burst(); onWoke(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="lys-wake" data-testid="lys-wake" style={manifest?.hero ? { backgroundImage: `linear-gradient(90deg, rgba(10,8,28,.96) 30%, rgba(10,8,28,.35)), url(${artUrl(manifest.hero)})` } : undefined}>
      <h2>{stranded ? `Lysica is on ${stranded.node}, which is offline` : 'Lysica is resting'}</h2>
      {stranded && <p className="callout" data-testid="lys-stranded">She comes back on her own when {stranded.node} reconnects. Waking her here starts a second
        Lysica; the first one keeps running there.</p>}
      <p>Wake her and she will command your Claude Code agents for you: start workers on any of your computers, keep an eye on them, answer what they ask, and
        move them to another account when one runs out. She can paint and look at pictures, search the web, and talk with you out loud.</p>
      <p className="muted small">She runs as a Claude Code session on the account with the most headroom, and follows your accounts as they run out.</p>
      {online.length > 1 && (
        <div className="pills">{online.map((n) => <button key={n.id} className={`pill${n.id === chosen ? ' on' : ''}`} onClick={() => setNodeId(n.id)}><Icon name="computer" /> {n.name}</button>)}</div>
      )}
      <button className="btn btn-primary btn-glow btn-big" onClick={() => void wake()} disabled={busy || !chosen} data-testid="lys-wake-btn">
        <Icon name="sparkles" /> {busy ? 'Waking her…' : !online.length ? 'No computer online' : stranded ? (another ? 'Yes, wake a second Lysica here' : 'Wake another Lysica here') : 'Wake Lysica'}
      </button>
      {error && <div className="error" data-testid="lys-wake-error">{error}</div>}
    </div>
  );
}
