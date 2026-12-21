// Lysica's living face (Credi's alive rules, creditcomex ui/credi/alive.svelte.ts): the frames of her current mood
// cross-fade in, she blinks on her own, her mouth follows her voice, and each mood has its own light (runes while she
// thinks, rings while she listens, sparkles when she celebrates, Zs when she dozes). Movement reads the voice and
// microphone levels in an animation frame and writes CSS variables, so React does not re-render at 60 fps. With reduced
// motion she is still, but for her mouth: it says that she is the one speaking.
import { useEffect, useRef, useState } from 'react';
import { useCommander, type LysicaManifest, type MoodFrames } from '../data/index.ts';
import { useMedia } from '../kit/index.ts';
import { pickMood, type Mood } from './mood.ts';
import { stillOf } from './still.ts';
import type { Recorder, Speaker } from './voice.ts';

/** A file of the look this manifest belongs to. */
const art = (m: LysicaManifest, p: string) => `${m.base}${p}`;

/** Preload every frame once, so a mood change never flashes an empty face. */
export function usePreload(manifest: LysicaManifest | null): void {
  useEffect(() => {
    if (!manifest) return;
    for (const f of Object.values(manifest.avatar.moods)) for (const p of [f.base, f.blink, f.talk]) if (p) { const i = new Image(); i.src = art(manifest, p); }
  }, [manifest]);
}

export function Avatar({ manifest, mood, speaker, recorder, size = 340, testId }: { manifest: LysicaManifest | null; mood: Mood; speaker?: Speaker; recorder?: Recorder; size?: number; testId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const { name } = useCommander();
  const moods = manifest?.avatar.moods ?? {};
  const shown = pickMood(mood, moods);
  const frames: MoodFrames | null = shown ? moods[shown] : null;
  const [layers, setLayers] = useState<Array<{ key: string; f: MoodFrames }>>([]);
  const [broken, setBroken] = useState(false); // a frame that fails to load (art not built yet) shows the sigil
  useEffect(() => setBroken(false), [manifest]);

  // Cross-fade: the new mood's frames go on top; the old ones fade out underneath and are dropped.
  useEffect(() => {
    if (!frames || !shown) return;
    setLayers((l) => (l.at(-1)?.key === shown ? l : [...l.slice(-1), { key: shown, f: frames }]));
    const t = setTimeout(() => setLayers((l) => l.slice(-1)), 420);
    return () => clearTimeout(t);
  }, [shown, frames]);

  // Blinks: every few seconds, sometimes twice.
  const calm = useMedia('(prefers-reduced-motion: reduce)');
  useEffect(() => {
    if (calm) return;
    let t: ReturnType<typeof setTimeout>;
    const blink = (twice: boolean) => {
      root.current?.classList.add('blinking');
      setTimeout(() => {
        root.current?.classList.remove('blinking');
        if (twice) setTimeout(() => blink(false), 160);
      }, 140);
    };
    const next = () => { t = setTimeout(() => { blink(Math.random() < 0.2); next(); }, 2400 + Math.random() * 3800); };
    next();
    return () => clearTimeout(t);
  }, [calm]);

  // Voice and microphone: the mouth opens on syllables, she bobs with her voice, the rings swell with the owner's.
  useEffect(() => {
    let raf = 0;
    let open = false;
    let since = 0;
    const tick = (now: number) => {
      const el = root.current;
      if (el) {
        const lvl = speaker?.speaking ? speaker.level : 0;
        const want = lvl > 0.07;
        if (want !== open && now - since > 70) { open = want; since = now; el.dataset.mouth = open ? 'open' : 'shut'; }
        el.style.setProperty('--lvl', lvl.toFixed(3));
        el.style.setProperty('--mic', (recorder?.recording ? recorder.level : 0).toFixed(3));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [speaker, recorder]);

  return (
    <div ref={root} className={`ava ava-${mood}`} style={{ ['--size' as string]: `${size}px` }} data-mood={mood} data-shown={shown ?? 'none'} data-testid={testId} data-mouth="shut">
      <div className="ava-halo" aria-hidden="true" />
      <div className="ava-rings" aria-hidden="true"><i /><i /><i /></div>
      <div className="ava-body">
        {frames && manifest && !broken ? layers.map((l, i) => (
          <div key={l.key} className={`ava-layer${i === layers.length - 1 ? ' on' : ' off'}`}>
            <img className="ava-frame ava-base" src={art(manifest, l.f.base)} alt={i === layers.length - 1 ? `${name}, ${mood}` : ''} draggable={false} onError={() => setBroken(true)} />
            {l.f.blink && <img className="ava-frame ava-blink" src={art(manifest, l.f.blink)} alt="" draggable={false} />}
            {l.f.talk && <img className="ava-frame ava-talk" src={art(manifest, l.f.talk)} alt="" draggable={false} />}
          </div>
        )) : <MoonSigil name={name} />}
      </div>
      <div className="ava-fx" aria-hidden="true">{FX[mood]}</div>
    </div>
  );
}

const FX: Partial<Record<Mood, JSX.Element>> = {
  thinking: <div className="fx-runes"><i>☾</i><i>✦</i><i>ᚱ</i></div>,
  determined: <div className="fx-runes fx-fast"><i>⚔</i><i>✧</i><i>☽</i></div>,
  sleepy: <div className="fx-zzz"><i>z</i><i>z</i><i>Z</i></div>,
  celebrate: <div className="fx-spark"><i>✦</i><i>✧</i><i>✦</i><i>★</i><i>✧</i><i>✦</i></div>,
  happy: <div className="fx-spark fx-soft"><i>✧</i><i>✦</i><i>✧</i></div>,
  love: <div className="fx-hearts"><i>♥</i><i>♥</i><i>♥</i></div>,
  witch: <div className="fx-spark fx-soft fx-stars"><i>★</i><i>✧</i><i>★</i><i>✦</i></div>,
  surprised: <div className="fx-pop"><i>!</i></div>,
  proud: <div className="fx-spark fx-soft"><i>✦</i><i>✧</i></div>,
};

/** Shown when this UI was built without her art: a crescent moon that still breathes and glows by mood. */
function MoonSigil({ name }: { name?: string }) {
  return (
    <svg className="ava-sigil" viewBox="0 0 100 100" aria-label={name} aria-hidden={name ? undefined : true}>
      <defs>
        <radialGradient id="lys-moon" cx="40%" cy="35%" r="70%"><stop offset="0" stopColor="#f4f1ff" /><stop offset=".6" stopColor="#b9a3e3" /><stop offset="1" stopColor="#5b47a8" /></radialGradient>
        <mask id="lys-crescent"><rect width="100" height="100" fill="#fff" /><circle cx="62" cy="42" r="30" fill="#000" /></mask>
      </defs>
      <circle cx="50" cy="50" r="34" fill="url(#lys-moon)" mask="url(#lys-crescent)" />
      <circle cx="30" cy="40" r="2.2" fill="#5ef2d6" />
    </svg>
  );
}

/** Her small round portrait (the canvas, the dock, the conversation), or the sigil when there is no art. */
export function Portrait({ manifest, size = 36, mood = 'idle' }: { manifest: LysicaManifest | null; size?: number; mood?: Mood }) {
  const m = manifest ? pickMood(mood, manifest.avatar.moods) : null;
  const src = manifest?.profile ? art(manifest, manifest.profile) : m && manifest ? art(manifest, manifest.avatar.moods[m].base) : null;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="lys-portrait" style={{ width: size, height: size }} aria-hidden="true">
      {src && failed !== src ? <img src={src} alt="" draggable={false} onError={() => setFailed(src)} /> : <MoonSigil />}
    </span>
  );
}

/** A file of a look, by its manifest. */
export const artUrl = art;

/** One of her pictures; a moving one shows its still twin to someone who asked their system for reduced motion. */
export function ArtImage({ manifest, file, ...img }: { manifest: LysicaManifest; file: string } & JSX.IntrinsicElements['img']) {
  const still = stillOf(manifest, file);
  return (
    <picture>
      {still && <source media="(prefers-reduced-motion: reduce)" srcSet={art(manifest, still)} />}
      <img src={art(manifest, file)} {...img} />
    </picture>
  );
}
