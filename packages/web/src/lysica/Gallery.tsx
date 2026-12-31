// Lysica's two shelves: the studio (every picture she painted, edited or was shown, newest first, and a box to paint
// one directly) and her sticker book (every sticker, static and animated, to look at, download for WhatsApp, or send
// her).
import { useEffect, useState } from 'react';
import { errorText, lysicaApi, useCommander, useDraft, type LysicaManifest, type Picture } from '../data/index.ts';
import { composes, Icon, relTime } from '../kit/index.ts';
import { ArtImage, artUrl } from './Avatar.tsx';

export function Studio({ gemini, onError }: { gemini: boolean; onError: (e: string) => void }) {
  const [items, setItems] = useState<Picture[] | null>(null);
  // Kept as the owner wrote it: the studio goes where a question, or a window made low, leaves her line alone.
  const [prompt, setPrompt] = useDraft('lysica.studio');
  const [aspect, setAspect] = useState('1:1');
  const [busy, setBusy] = useState(false);
  const load = () => lysicaApi.pictures().then(setItems).catch((e) => { setItems([]); onError(errorText(e)); });
  useEffect(() => { void load(); }, []);
  const paint = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    try { await lysicaApi.paint(prompt.trim(), aspect); setPrompt(''); await load(); } catch (e) { onError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="lys-shelf" data-testid="lys-studio">
      <div className="lys-paint" data-writes={gemini || undefined}>
        <input value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !composes(e.nativeEvent)) void paint(); }}
          placeholder={gemini ? 'Describe a picture: subject, setting, light, colours, style…' : 'The studio needs GEMINI_API_KEY on the hub'} disabled={!gemini || busy} data-testid="lys-paint-input" />
        <select value={aspect} onChange={(e) => setAspect(e.target.value)} disabled={!gemini || busy} aria-label="Shape">
          {['1:1', '4:5', '3:4', '16:9', '9:16', '3:2'].map((a) => <option key={a}>{a}</option>)}
        </select>
        <button className="btn btn-primary btn-small" onClick={() => void paint()} disabled={!gemini || busy || !prompt.trim()} data-testid="lys-paint">
          <Icon name="sparkles" /> {busy ? 'Painting…' : 'Paint'}
        </button>
      </div>
      {items === null ? <p className="muted small">Opening the studio…</p> : items.length === 0
        ? <p className="muted small">Nothing painted yet. Ask her for a picture, or paint one here.</p>
        : (
          <div className="lys-grid">
            {items.map((p) => (
              <a key={p.id} className="lys-tile" href={p.url} target="_blank" rel="noopener" title={p.prompt ?? p.kind}>
                <img src={p.url} alt={p.prompt ?? p.kind} loading="lazy" />
                <span><b>{p.kind === 'edit' ? 'retouched' : p.kind === 'upload' ? 'shown to her' : 'painted'}</b> · {relTime(p.createdAt)}{p.prompt ? ` · ${p.prompt}` : ''}</span>
              </a>
            ))}
          </div>
        )}
    </div>
  );
}

export function StickerBook({ manifest, onSend }: { manifest: LysicaManifest | null; onSend: (text: string) => void }) {
  const c = useCommander();
  if (!manifest) return <p className="muted small">Her sticker pack was not built into this page.</p>;
  const all = [...(manifest.animated ?? []).map((s) => ({ ...s, animated: true })), ...manifest.stickers.map((s) => ({ ...s, animated: false }))];
  return (
    <div className="lys-shelf" data-testid="lys-stickerbook">
      <p className="muted small">
        {manifest.stickers.length} stickers and {manifest.animated?.length ?? 0} animated ones, 512 × 512 WebP made for WhatsApp. Click one to send it to her;
        the arrow downloads it.
      </p>
      <div className="lys-grid lys-grid-stickers">
        {all.map((s) => (
          <div key={s.file} className={`lys-stickercard${s.witch ? ' witch' : ''}`}>
            <button onClick={() => onSend(`[sticker: ${s.id}]`)} title={`Send “${s.caption}” to ${c.name}`}><ArtImage manifest={manifest} file={s.file} alt={s.caption} loading="lazy" /></button>
            <span>{s.caption}{s.animated ? <i className="chip">animated</i> : null}</span>
            <a className="icon-btn" href={artUrl(manifest, s.file)} download={`${c.look}-${s.id}.webp`} aria-label={`Download ${s.caption}`}><Icon name="chevron" /></a>
          </div>
        ))}
      </div>
      {Object.keys(manifest.avatar.animated ?? {}).length > 0 && (
        <>
          <h3 className="lys-shelf-title">Her animated avatar</h3>
          <div className="lys-grid lys-grid-stickers" data-testid="lys-animated-avatar">
            {Object.entries(manifest.avatar.animated ?? {}).map(([name, file]) => (
              <div key={file} className="lys-stickercard">
                <ArtImage manifest={manifest} file={file} alt={`${c.name}, ${name}`} loading="lazy" />
                <span>{name === 'talk' ? 'Talking' : 'Idle'} · for a profile picture</span>
                <a className="icon-btn" href={artUrl(manifest, file)} download={`${c.look}-avatar-${name}.webp`} aria-label={`Download her ${name} avatar`}><Icon name="chevron" /></a>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
