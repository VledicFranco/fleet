// Renders the web app's icons (assets/icons/*.png) from assets/icons/icon.svg with Playwright's Chromium, and records the
// SVG's hash in assets/icons/rendered-from.sha256 so pwa.test.ts fails when the PNGs are older than their source. Run
// after changing icon.svg: npm --workspace @fleet/web run icons (once per machine: npx playwright install chromium)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'icons');
const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');
const sizes = { 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180 };

const browser = await chromium.launch();
try {
  for (const [file, size] of Object.entries(sizes)) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const sized = svg.replace('width="512" height="512"', `width="${size}" height="${size}"`);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#06070b">${sized}</body></html>`);
    await page.screenshot({ path: path.join(dir, file), clip: { x: 0, y: 0, width: size, height: size } });
    await page.close();
    console.log(`icons: ${file} ${size}x${size}`);
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(dir, 'rendered-from.sha256'), crypto.createHash('sha256').update(svg).digest('hex') + '\n');
