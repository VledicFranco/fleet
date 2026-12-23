// The rules of the form that connects an account (Form.tsx): where each field starts, which are shown, what is still
// missing, and what is sent. The hub checks it all again. Pure, but for the pointer (`onPhone`).
import type { ConfigField, PluginInstance } from '@fleet/protocol';

export type Values = Record<string, string | number | boolean | undefined>;

/** Between scanning a code and typing one, on a phone: it cannot scan its own screen, whatever the plugin starts with. */
const byCode = (f: ConfigField, onPhone: boolean) => (onPhone && f.kind === 'choice' && f.required ? f.options?.find((o) => o.value === 'code')?.value : undefined);

export function startValues(fields: readonly ConfigField[], instance: PluginInstance | null, onPhone = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false): Values {
  return Object.fromEntries(fields.map((f) => {
    if (f.kind === 'secret') return [f.name, '']; // never sent to the page, so never shown: only that it is set
    const kept = instance?.config[f.name];
    if (typeof kept === 'string' || typeof kept === 'number' || typeof kept === 'boolean') return [f.name, kept];
    return [f.name, byCode(f, onPhone) ?? f.initial ?? (f.kind === 'toggle' || f.kind === 'accept' ? false : f.kind === 'choice' && f.required ? f.options?.[0]?.value ?? '' : '')];
  }));
}

export const shownFields = (fields: readonly ConfigField[], values: Values): ConfigField[] => fields.filter((f) => !f.when || values[f.when.field] === f.when.is);

const empty = (v: Values[string]) => v === undefined || (typeof v === 'string' && !v.trim());

/** The label of the first thing the owner still has to give, or null. */
export function missing(fields: readonly ConfigField[], values: Values, instance: PluginInstance | null): string | null {
  for (const f of shownFields(fields, values)) {
    const v = values[f.name];
    if (f.kind === 'accept' && f.required !== false && v !== true) return f.label;
    if (f.kind === 'number' && !empty(v) && !Number.isFinite(Number(v))) return `${f.label}, as a number`;
    if (f.required && f.kind !== 'toggle' && f.kind !== 'accept' && empty(v) && !(f.kind === 'secret' && instance?.secrets.includes(f.name))) return f.label;
  }
  return null;
}

/** Only the fields on screen; an empty secret stays as it is in the vault, an empty field is left out. */
export function valuesToSend(fields: readonly ConfigField[], values: Values, instance: PluginInstance | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of shownFields(fields, values)) {
    const v = values[f.name];
    if (empty(v)) { if (instance && f.kind !== 'secret' && instance.config[f.name] !== undefined) out[f.name] = null; continue; }
    out[f.name] = f.kind === 'number' ? Number(v) : typeof v === 'string' ? v.trim() : v;
  }
  return out;
}
