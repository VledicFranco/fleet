// Speech audio as a WAV file a browser can play: newer speech models answer `audio/wav` already, older ones raw 16-bit
// PCM (`audio/L16;codec=pcm;rate=24000`), which gets a 44-byte RIFF header here. Pure.

/** Audio bytes and their type (the same shape as the client's Media, declared here so the two files do not import each other). */
export interface Audio { mimeType: string; data: Buffer }

/** A WAV (RIFF, PCM) header in front of little-endian signed 16-bit samples. */
export function pcmToWav(pcm: Buffer, rate = 24_000, channels = 1): Buffer {
  const h = Buffer.alloc(44);
  const byteRate = rate * channels * 2;
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(byteRate, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Whatever audio Gemini sent, as `audio/wav`. Another container (mp3, ogg) passes through unchanged. */
export function asWav(m: Audio): Audio {
  const t = m.mimeType.toLowerCase();
  if (t.startsWith('audio/wav') || t.startsWith('audio/x-wav')) return { mimeType: 'audio/wav', data: m.data };
  if (t.startsWith('audio/l16') || t.includes('codec=pcm')) {
    const rate = Number(/rate=(\d+)/.exec(t)?.[1] ?? 24_000);
    return { mimeType: 'audio/wav', data: pcmToWav(m.data, rate) };
  }
  return m;
}
