// What the tests of the images in a prompt box share: small images, a worker, its box as it is drawn, and a hub that takes them.
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { answered, draw, hub, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

export const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Two of the same `n` are the same image; one of 256 and more is longer. */
export const png = (n = 1, name = 'shot.png') => new File([new Uint8Array([...PNG, ...(n > 255 ? [n >> 8] : []), n & 255])], name, { type: 'image/png' });
export const session = (id: string, more: object = {}) => ({ id, name: id, role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...more }) as unknown as SessionInfo;
export const view = (s: SessionInfo) => createElement(Composer, { s, asks: null, onGoOn: () => undefined });
export const NODE = { id: 'n', name: 'n', online: true, pictures: true };
export const ID = (n: number) => String(n).padStart(32, '0');
/** A hub that takes the pictures of `id`: each gets the next of these ids. */
export const takesPictures = (id: string) => { let n = 0; hub.set(`/api/sessions/${id}/pictures`, () => ({ id: ID(++n), type: 'image/png', bytes: 9 })); };
/** The image `png(n)` that the page sends. */
export const sent = (body: Record<string, unknown>): number => { const b = [...Buffer.from(String(body.data), 'base64').subarray(PNG.length)]; return b.reduce((n, x) => n * 256 + x, 0); };

/** A button that just came takes no tap yet (kit/moved.ts). */
export const stands = () => wait(500);
export const settled = async () => { for (let i = 0; i < 4; i++) await answered(); };
export const pick = async (p: Drawn, ...files: File[]) => { await p.fire('picture-field', 'onChange', { target: { files, value: '' } }); await settled(); };
/** How many there are, what is said of them, and whether Send is off. */
export const states = (p: Drawn) => [p.text('pictures') === null ? 0 : p.with('pictures', 'data-state'), p.text('pictures-wrong'), p.props('composer-send').disabled];
/** A page opened anew on what the one before kept of `from`: a session this page has not drawn yet. */
export const anew = async (from: string, id: string, more: object = {}) => { localStorage.setItem(`fleet.pictures.${id}`, localStorage.getItem(`fleet.pictures.${from}`)!); return draw(view(session(id, more))); };
