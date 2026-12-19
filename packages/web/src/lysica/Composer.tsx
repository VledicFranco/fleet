// Talking to Lysica: type (Enter sends, Shift+Enter breaks a line), or tap the moon to speak (tap again, or let go of
// Space, and what you said is transcribed and sent), attach a picture (it goes to her studio and she can look at it),
// or send her a sticker. While she works, the stop button interrupts her turn.
import { useEffect, useRef, useState } from 'react';
import { errorText, lysicaApi, useLocal, type LysicaManifest } from '../data/index.ts';
import { Icon } from '../kit/index.ts';
import { ArtImage } from './Avatar.tsx';
import { Recorder } from './voice.ts';

export function Composer({ onSend, onStop, busy, disabled, voice, recorder, manifest, onError }: {
  onSend: (text: string) => Promise<void>; onStop: () => void; busy: boolean; disabled: boolean; voice: boolean;
  recorder: Recorder; manifest: LysicaManifest | null; onError: (e: string) => void;
}) {
  const [text, setText] = useLocal('draft.lysica', ''); // a reload into a new release keeps what was being written
  const [hearing, setHearing] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [stickers, setStickers] = useState(false);
  const [uploading, setUploading] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  const send = async (t = text) => {
    const v = t.trim();
    if (!v || disabled) return;
    setText('');
    try { await onSend(v); } catch (e) { setText(v); onError(errorText(e)); }
  };

  const finishVoice = async (blob: Blob) => {
    setHearing(false);
    if (blob.size < 1200) return; // a tap, not words
    setTranscribing(true);
    try {
      const said = (await lysicaApi.transcribe(blob)).trim();
      if (said) await send(text.trim() ? `${text.trim()} ${said}` : said);
    } catch (e) { onError(`I could not hear that: ${errorText(e)}`); } finally { setTranscribing(false); }
  };

  const toggleMic = async () => {
    if (recorder.recording) { await finishVoice(await recorder.stop()); return; }
    try { await recorder.start((b) => void finishVoice(b)); setHearing(true); } catch (e) { onError(`The microphone did not open: ${errorText(e)}`); }
  };

  // Hold Space (outside a text field) to talk; let go to send.
  useEffect(() => {
    if (!voice) return;
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.code !== 'Space' || e.repeat || recorder.recording || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) return;
      e.preventDefault();
      void toggleMic();
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space' && recorder.recording) { e.preventDefault(); void toggleMic(); } };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  const attach = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try {
      const p = await lysicaApi.upload(f, f.name);
      setText((t) => `${t ? `${t}\n` : ''}${p.markdown}\n`);
      box.current?.focus();
    } catch (e) { onError(errorText(e)); } finally { setUploading(false); if (file.current) file.current.value = ''; }
  };

  const canVoice = voice && Recorder.supported();
  // Browsers open the microphone only on https or localhost; say so rather than hide the button.
  const noMic = voice && !canVoice ? (window.isSecureContext ? 'This browser cannot record audio.' : 'Voice needs https or localhost: browsers only open the microphone there.') : null;
  return (
    <div className="lys-composer">
      {stickers && manifest && (
        <div className="lys-stickerbar" data-testid="lys-stickerbar">
          {[...manifest.stickers, ...(manifest.animated ?? [])].map((s) => (
            <button key={s.file} className="lys-stickerpick" title={s.caption} onClick={() => { setStickers(false); void send(`[sticker: ${s.id}]`); }}>
              <ArtImage manifest={manifest} file={s.file} alt={s.caption} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      <div className={`lys-inputrow${hearing ? ' hearing' : ''}`}>
        {canVoice && (
          <button className={`lys-mic${hearing ? ' on' : ''}${transcribing ? ' busy' : ''}`} onClick={() => void toggleMic()} disabled={disabled || transcribing}
            aria-label={hearing ? 'Stop and send' : 'Talk to Lysica'} title={hearing ? 'Stop and send (or let go of Space)' : 'Talk (or hold Space)'} data-testid="lys-mic">
            <span className="lys-mic-moon" /><span className="lys-mic-ring" />
          </button>
        )}
        {noMic && <button className="lys-mic" disabled aria-label={noMic} title={noMic} data-testid="lys-mic-off"><span className="lys-mic-moon" /></button>}
        <textarea ref={box} value={text} rows={1} placeholder={hearing ? 'Listening…' : transcribing ? 'Writing down what you said…' : 'Tell Lysica what you need…'}
          onChange={(e) => setText(e.target.value)} disabled={disabled}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } if (e.key === 'Escape' && busy) onStop(); }}
          data-testid="lys-input" />
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => void attach(e.target.files?.[0])} />
        <button className="icon-btn" onClick={() => file.current?.click()} disabled={disabled || uploading} title="Show her a picture" aria-label="Attach a picture"><Icon name={uploading ? 'clock' : 'folder'} /></button>
        {manifest && manifest.stickers.length > 0 && (
          <button className={`icon-btn${stickers ? ' on' : ''}`} onClick={() => setStickers((v) => !v)} title="Send a sticker" aria-label="Stickers" data-testid="lys-stickers"><Icon name="sparkles" /></button>
        )}
        {busy
          ? <button className="btn btn-small lys-stop" onClick={onStop} title="Interrupt her (Esc)" data-testid="lys-stop"><Icon name="stop" /> Stop</button>
          : <button className="btn btn-primary btn-small lys-send" onClick={() => void send()} disabled={disabled || !text.trim()} data-testid="lys-send"><Icon name="send" /> Send</button>}
      </div>
    </div>
  );
}
