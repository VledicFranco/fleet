// How Fleet words its requests to Gemini, as pure functions. The edit recipe is Mili's (mallow docs/guia-prompting.md
// §4): one change per pass, the rest locked, "Change nothing else". The transcription prompt is Mili's speech prompt.

/** An edit of Image 1: lock everything, make exactly this one change. Extra references (Image 2…) are for look only. */
export function editPrompt(change: string, extraRefs = 0): string {
  const c = change.trim();
  if (!c) throw new Error('an edit needs a change');
  const refs = extraRefs > 0 ? ` Images 2${extraRefs > 1 ? `–${extraRefs + 1}` : ''} are references for the look of what you add; do not copy their framing.` : '';
  return [
    'Image 1 is the picture to edit.',
    `Lock: keep the composition, framing, characters, faces, colours, lighting, style and any text of Image 1 exactly as they are.${refs}`,
    `Change: ${c}`,
    'Amount: only as much as that change needs, blended in naturally.',
    'Change nothing else.',
  ].join('\n');
}

/** Exact transcription in the spoken language; names help the model spell what it hears. */
export function transcribePrompt(names: string[]): string {
  const hint = names.filter(Boolean).slice(0, 30).join(', ');
  return [
    'Transcribe exactly what is said in this recording, in the language it is spoken.',
    'Output only the words, with normal punctuation. No timestamps, no speaker labels, no notes.',
    'If nothing intelligible is said, output nothing.',
    hint ? `Names that may appear: ${hint}.` : '',
  ].filter(Boolean).join('\n');
}
