// Ambient particle field behind the UI, plus short spark bursts for moments worth marking
// (session started, account ready, rotation done). One canvas, one rAF loop. It stops when the tab is
// hidden and draws a single still frame when the OS asks for reduced motion.
import { useEffect, useRef } from 'react';

interface Dot { x: number; y: number; vx: number; vy: number; r: number; tw: number; hue: 0 | 1 }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; hue: 0 | 1 | 2 }

const HUES = ['255, 142, 99', '140, 150, 255', '120, 230, 190'] as const; // coral, periwinkle, mint
let emit: ((x: number, y: number, n: number) => void) | null = null;

/** Throw a burst of sparks from a point (defaults to upper middle of the window). */
export function burst(x = window.innerWidth / 2, y = window.innerHeight * 0.3, n = 44): void {
  emit?.(x, y, n);
}
export function burstFrom(el: Element | null, n = 44): void {
  if (!el) { burst(undefined, undefined, n); return; }
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, n);
}

export function ParticleField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let dpr = 1;
    let w = 0, h = 0, raf = 0, last = 0;
    let dots: Dot[] = [];
    let sparks: Spark[] = [];
    const mouse = { x: -9999, y: -9999 };

    const mk = (): Dot => ({
      x: Math.random() * w, y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.22, vy: (Math.random() - 0.5) * 0.22,
      r: 0.6 + Math.random() * 1.5, tw: Math.random() * Math.PI * 2, hue: Math.random() < 0.6 ? 0 : 1,
    });
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      // The backing store is dpr times larger for sharpness; the element itself must stay exactly the
      // window's size in CSS pixels. Without the explicit style size a canvas displays at its backing
      // size, so on a 2x screen everything (and the pointer links) would land at twice the position.
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(110, Math.max(36, (w * h) / 15000)));
      dots = Array.from({ length: n }, mk);
      if (reduced) draw(0, 0);
    };

    const LINK = 128, REACH = 190;
    const draw = (t: number, dt: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (const d of dots) {
        d.x += d.vx * dt; d.y += d.vy * dt;
        if (d.x < -20) d.x = w + 20; else if (d.x > w + 20) d.x = -20;
        if (d.y < -20) d.y = h + 20; else if (d.y > h + 20) d.y = -20;
      }
      ctx.lineWidth = 1;
      for (let i = 0; i < dots.length; i++) {
        const a = dots[i];
        for (let j = i + 1; j < dots.length; j++) {
          const b = dots[j];
          const dx = a.x - b.x, dy = a.y - b.y;
          if (dx > LINK || dx < -LINK || dy > LINK || dy < -LINK) continue;
          const dist = Math.hypot(dx, dy);
          if (dist > LINK) continue;
          ctx.strokeStyle = `rgba(150, 160, 220, ${(1 - dist / LINK) * 0.11})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
        const md = Math.hypot(a.x - mouse.x, a.y - mouse.y);
        if (md < REACH) {
          ctx.strokeStyle = `rgba(${HUES[0]}, ${(1 - md / REACH) * 0.32})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
        }
        const alpha = 0.32 + 0.3 * Math.sin(a.tw + t / 1400);
        ctx.fillStyle = `rgba(${HUES[a.hue]}, ${alpha})`;
        ctx.beginPath(); ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2); ctx.fill();
      }
      for (const s of sparks) {
        s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 0.0055 * dt; s.vx *= 0.992; s.vy *= 0.992;
        const k = Math.max(0, s.life / s.max);
        ctx.fillStyle = `rgba(${HUES[s.hue]}, ${k})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r * (0.4 + k), 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(${HUES[s.hue]}, ${k * 0.18})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 4 * k, 0, Math.PI * 2); ctx.fill();
      }
      sparks = sparks.filter((s) => s.life > 0);
      ctx.globalCompositeOperation = 'source-over';
    };

    const frame = (t: number) => {
      const dt = Math.min(48, last ? t - last : 16);
      last = t;
      draw(t, dt / 16);
      raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!raf && !reduced && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
    const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
    const onVis = () => (document.hidden ? stop() : start());
    const onMove = (e: PointerEvent) => { mouse.x = e.clientX; mouse.y = e.clientY; };
    const onLeave = () => { mouse.x = -9999; mouse.y = -9999; };

    emit = (x, y, n) => {
      if (reduced) return;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 1.2 + Math.random() * 4.6;
        const max = 520 / 16 + Math.random() * (900 / 16);
        sparks.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 1.2, life: max, max, r: 1 + Math.random() * 1.8, hue: (i % 3) as 0 | 1 | 2 });
      }
      if (sparks.length > 600) sparks = sparks.slice(-600);
    };

    resize();
    start();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      emit = null;
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return (
    <>
      <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
      <canvas ref={ref} className="particles" aria-hidden="true" />
    </>
  );
}
