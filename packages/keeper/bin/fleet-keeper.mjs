#!/usr/bin/env node
// Launcher: runs the TypeScript entry through tsx (no build step).
import { register } from 'tsx/esm/api';
register();
await import('../src/main.ts');
