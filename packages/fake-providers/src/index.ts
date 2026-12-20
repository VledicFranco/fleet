// @fleet/fake-providers: one server that stands in for every service a plugin reads, for the end-to-end suite, the test
// environments and anybody who wants to see the canvas with something on it. No real account, no network.
import type { ChildProvider, Provider, World } from './provider.ts';
import { world } from './provider.ts';
import { github } from './github.ts';
import { google } from './google.ts';
import { slack } from './slack.ts';
import { whatsapp } from './whatsapp.ts';

export { FakeProviders, type Seen } from './server.ts';
export { world, type Answer, type Asked, type ChildProvider, type Mode, type Provider, type Seed, type World } from './provider.ts';

/** Every stand-in, in one world. */
export const everyProvider = (w: World = world()): { providers: Provider[]; children: ChildProvider[] } => ({ providers: [google(w), slack(w), github(w)], children: [whatsapp(w)] });
