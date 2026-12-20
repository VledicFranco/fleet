// The adapter for the operating system this node runs on (O-12).
import { linuxReader } from './linux.ts';
import { macosReader } from './macos.ts';
import type { ResourceReader } from './port.ts';
import { windowsReader } from './windows.ts';

export function systemReader(platform: NodeJS.Platform = process.platform): ResourceReader {
  if (platform === 'win32') return windowsReader();
  return platform === 'darwin' ? macosReader() : linuxReader();
}
