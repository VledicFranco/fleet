// @fleet/claude's door: everything Fleet knows about the `claude` program, in one adapter: its command line,
// environment and per-session --settings, the screen classifier, the /usage parser, usage records, transcripts, the
// versions Fleet knows and the non-interactive CLI calls. P-3: it never reads credentials; login state comes from
// `claude auth status`.
export * from './launch.ts';
export * from './classify.ts';
export * from './cli.ts';
export * from './transcript.ts';
export * from './usage.ts';
export * from './version.ts';
