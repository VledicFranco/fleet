// The UI kit every view shares: pure formatting, events in plain words, the attention rule, routing and store hooks,
// icons, small widgets and the particle field. Views import it from here, never a file behind it.
export * from './format.ts';
export * from './events.ts';
export * from './attention.ts';
export * from './route.ts';
export * from './icons.tsx';
export * from './widgets.tsx';
export * from './particles.tsx';
export { taskReasonText, taskStatusText } from './tasks.ts';
