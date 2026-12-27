// Voices in the browser: the Speaker plays Lysica's replies piece by piece (fetching the next piece while one plays) and
// measures how loud she is, so her face can move with her words; the Recorder captures the owner's microphone (with a
// level for the listening rings) and hands back the recording for transcription. Web Audio and MediaRecorder only;
// the network goes through data/ (the speech fetcher is passed in).

type Listener = () => void;

class Emitter {
  private listeners = new Set<Listener>();
  subscribe = (fn: Listener): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  protected emit(): void { for (const l of this.listeners) l(); }
}

let sharedCtx: AudioContext | null = null;
function audioContext(): AudioContext | null {
  const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) return null;
  sharedCtx ??= new Ctor();
  return sharedCtx;
}

/** RMS of an analyser's current waveform, 0..1. */
function rms(a: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  a.getByteTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
  return Math.sqrt(sum / buf.length);
}

export class Speaker extends Emitter {
  speaking = false;
  /** How loud she is right now, 0..1, smoothed (read it in an animation frame; it does not emit). */
  level = 0;
  error: string | null = null;
  private gen = 0;
  private source: AudioBufferSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private raf = 0;
  /** A reply that arrived before the browser let audio start (no click yet since the page loaded). */
  private waiting: string[] | null = null;

  constructor(private readonly fetchSpeech: (text: string) => Promise<ArrayBuffer>) { super(); }

  getSpeaking = (): boolean => this.speaking;
  getError = (): string | null => this.error;

  /** Call from a click or key press: browsers start audio only after a gesture. A reply that was waiting plays now. */
  unlock(): void {
    const ctx = audioContext();
    if (!ctx || ctx.state === 'running') return;
    void ctx.resume().then(() => {
      const w = this.waiting;
      this.waiting = null;
      if (w && ctx.state === 'running') void this.say(w);
    }, () => undefined);
  }

  /** Say these pieces in order; a new say() or stop() cuts the current one off. */
  async say(pieces: string[]): Promise<void> {
    this.stop();
    const ctx = audioContext();
    if (!ctx || !pieces.length) return;
    const g = ++this.gen;
    const running = () => ctx.state === 'running';
    if (!running()) {
      // Without a gesture since the page loaded, audio never starts and the clip would never end: wait for one instead.
      await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 300))]);
      if (g !== this.gen) return; // stopped (or replaced) while waiting
      if (!running()) {
        this.waiting = pieces;
        this.error = 'Click or press a key in her conversation to hear her.';
        this.emit();
        return;
      }
    }
    this.waiting = null;
    this.speaking = true;
    this.error = null;
    this.emit();
    this.meter();
    const fetchOne = (t: string) => this.fetchSpeech(t).then((b) => ctx.decodeAudioData(b));
    let next: Promise<AudioBuffer> | null = fetchOne(pieces[0]);
    try {
      for (let i = 0; i < pieces.length && next; i++) {
        const buffer: AudioBuffer = await next;
        next = i + 1 < pieces.length ? fetchOne(pieces[i + 1]) : null;
        next?.catch(() => undefined);
        if (g !== this.gen) return;
        await this.play(ctx, buffer);
        if (g !== this.gen) return;
      }
    } catch (e) {
      if (g === this.gen) this.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (g === this.gen) this.finish();
    }
  }

  stop(): void {
    this.gen++;
    this.waiting = null;
    if (this.error) { this.error = null; this.emit(); }
    try { this.source?.stop(); } catch { /* already stopped */ }
    this.source = null;
    if (this.speaking) this.finish();
  }

  private finish(): void {
    cancelAnimationFrame(this.raf);
    this.speaking = false;
    this.level = 0;
    this.emit();
  }

  private play(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      this.analyser ??= ctx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
      this.analyser.connect(ctx.destination);
      src.onended = () => { src.disconnect(); resolve(); };
      this.source = src;
      src.start();
    });
  }

  private meter(): void {
    const buf = new Uint8Array(new ArrayBuffer(512));
    const tick = () => {
      if (!this.speaking) return;
      const raw = this.analyser ? Math.min(1, rms(this.analyser, buf) * 3.2) : 0;
      this.level = this.level * 0.55 + raw * 0.45;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
}

const RECORD_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
export const MAX_RECORDING_MS = 90_000;

export class Recorder extends Emitter {
  recording = false;
  /** When it last began to listen. */
  since = 0;
  /** The browser is opening the microphone, or asking the owner whether it may. */
  opening = false;
  /** Each start and each stop is a turn: a microphone that opens after its turn is over is shut again. */
  private turn = 0;
  /** The microphone's loudness, 0..1 (read it in an animation frame; it does not emit). */
  level = 0;
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private raf = 0;
  private limit: ReturnType<typeof setTimeout> | null = null;
  private done: ((b: Blob) => void) | null = null;

  getRecording = (): boolean => this.recording;
  static supported(): boolean { return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia; }

  /** Starts listening, or answers false when it was stopped before the microphone was open. `onShut` gets a recording that nobody stopped, cut wherever the owner was: it ran past the limit, or the browser ended it (the microphone was unplugged, or a call took it). */
  async start(onShut: (b: Blob, by: 'limit' | 'browser') => void): Promise<boolean> {
    if (this.recording || this.opening) return this.recording;
    const turn = ++this.turn;
    this.opening = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (turn !== this.turn) return false;
      this.opening = false;
      throw e;
    }
    if (turn !== this.turn) { for (const t of stream.getTracks()) t.stop(); return false; }
    this.opening = false;
    this.stream = stream;
    const mimeType = RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.onstop = () => {
      const blob = new Blob(this.chunks, { type: (this.rec?.mimeType || mimeType || 'audio/webm').split(';')[0] });
      this.release();
      const { done } = this;
      this.done = null;
      if (done) done(blob); else onShut(blob, 'browser');
    };
    this.rec.start(250);
    this.recording = true;
    this.since = Date.now();
    this.listen();
    this.limit = setTimeout(() => { void this.stop().then((b) => onShut(b, 'limit')); }, MAX_RECORDING_MS);
    this.emit();
    return true;
  }

  /** Gives up on a microphone that is not open yet. */
  private giveUp(): void {
    this.turn++;
    this.opening = false;
  }

  /** Stops and returns what was said: nothing, when the microphone was not open yet. */
  stop(): Promise<Blob> {
    this.giveUp();
    return new Promise((resolve) => {
      if (!this.rec || this.rec.state === 'inactive') { this.release(); resolve(new Blob([], { type: 'audio/webm' })); return; }
      this.done = resolve;
      this.rec.stop();
    });
  }

  cancel(): void {
    this.giveUp();
    this.done = null;
    if (this.rec) this.rec.onstop = null; // nobody wants what it heard
    try { this.rec?.stop(); } catch { /* inactive */ }
    this.release();
  }

  private listen(): void {
    const ctx = audioContext();
    if (!ctx || !this.stream) return;
    const a = ctx.createAnalyser();
    a.fftSize = 512;
    ctx.createMediaStreamSource(this.stream).connect(a);
    const buf = new Uint8Array(new ArrayBuffer(512));
    const tick = () => {
      if (!this.recording) return;
      this.level = this.level * 0.6 + Math.min(1, rms(a, buf) * 4) * 0.4;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private release(): void {
    if (this.limit) clearTimeout(this.limit);
    this.limit = null;
    cancelAnimationFrame(this.raf);
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.rec = null;
    const was = this.recording;
    this.recording = false;
    this.level = 0;
    if (was) this.emit();
  }
}
