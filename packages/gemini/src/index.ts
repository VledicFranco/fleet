// @fleet/gemini's door: Gemini behind a port. `createGemini({ apiKey, fetch? })` returns the client the hub uses for
// Lysica's design, vision, search, speech and transcription; the prompt recipes and the WAV helper are exported for the
// asset scripts and tests.
export { createGemini, GeminiError, DEFAULT_MODELS, DEFAULT_VOICE, VOICES, ASPECT_RATIOS } from './client.ts';
export type { Gemini, GeminiConfig, GeminiModels, Media, AspectRatio, ImageSize, Source } from './client.ts';
export { editPrompt, transcribePrompt } from './prompts.ts';
export { pcmToWav, asWav } from './wav.ts';
