// Reduced motion: the still picture to show instead of a moving one.
import type { LysicaManifest } from '../data/index.ts';

/** The still picture for a moving one: an animated sticker's static twin, or her idle frame for an avatar loop. */
export function stillOf(manifest: LysicaManifest | null, file: string): string | undefined {
  if (!manifest) return undefined;
  const sticker = /^stickers\/animated\/(.+)\.webp$/.exec(file)?.[1];
  if (sticker) return manifest.stickers.find((s) => s.id === sticker)?.file;
  if (file.startsWith('avatar/animated/')) return manifest.avatar.moods.idle?.base;
  return undefined;
}
