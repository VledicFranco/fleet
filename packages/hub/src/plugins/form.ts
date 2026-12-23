// A form the owner sent for a connection, taken: held to the plugin's fields and to its own say, and each secret put in the
// vault. What is wrong with it is a 400 in words, while the owner still has the form open.
import { plain, type AnyPlugin } from '@fleet/plugin-kit';
import { CONNECTION_TITLE_MAX } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { readForm, shownConfig, type Form } from './rules.ts';
import type { PluginStore, Row } from './store.ts';

export const titleOf = (v: unknown): string | null => (typeof v === 'string' && plain(v, CONNECTION_TITLE_MAX)) || null;

export function formOf(p: AnyPlugin, values: unknown, was: Row | undefined): Form {
  if (values !== undefined && (values === null || typeof values !== 'object' || Array.isArray(values))) throw new HttpError(400, 'values is an object');
  let form: Form;
  try { form = readForm(p.manifest.fields, (values ?? {}) as Record<string, unknown>, was); } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'that form does not fit'); }
  try { p.config.parse(shownConfig(p.manifest.fields, form.config)); } catch (e) { throw new HttpError(400, (e as { issues?: Array<{ message: string }> }).issues?.[0]?.message ?? 'those settings do not fit together'); }
  return form;
}

export function keepSecret(store: PluginStore, row: Row, p: AnyPlugin, name: string, value: string): void {
  try { store.saveSecret(row.id, name, value, `${p.manifest.title}: ${row.title}`); } catch (e) { throw new HttpError(400, (e as { name?: string }).name === 'VaultRefused' ? (e as Error).message : 'the vault did not take that value'); }
}
