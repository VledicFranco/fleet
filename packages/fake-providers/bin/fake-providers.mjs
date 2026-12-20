#!/usr/bin/env node
// Runs the stand-ins by themselves: `fake-providers [port]` (7390). Point a test hub at it with
// FLEET_PLUGIN_UPSTREAM=http://127.0.0.1:7390.
import { register } from 'tsx/esm/api';
register();
const { FakeProviders, everyProvider } = await import('../src/index.ts');
const f = await FakeProviders.start({ ...everyProvider(), port: Number(process.argv[2] ?? 7390) });
console.log(`stand-ins for every plugin's provider at ${f.url}`);
