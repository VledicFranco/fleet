// Columns a table gained after it was first made. Adding one is safe beside the release before (ADR-006): that hub names
// the columns it writes, so it leaves the new ones empty, and reads past them.
import type { DatabaseSync } from 'node:sqlite';
import { WrittenWith } from '@fleet/protocol';

/** Gives `table` the columns it does not have yet. */
export function addColumns(db: DatabaseSync, table: string, columns: Record<string, 'TEXT' | 'INTEGER'>): void {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: unknown }>).map((c) => String(c.name)));
  for (const [c, type] of Object.entries(columns)) if (!have.has(c)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${type}`);
}

/** The `integrity` column as it is read: undefined where no hub wrote it. */
export const writtenWith = (v: unknown): WrittenWith | undefined => WrittenWith.safeParse(v).data;
