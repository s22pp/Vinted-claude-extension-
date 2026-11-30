import type { EraDatabase } from './db';

/**
 * A complete copy of ERA's local data, as one JSON file the seller keeps. ERA stores everything in this
 * browser only: a new computer, a reinstall or a cleared profile would lose it without a backup.
 * Restoring REPLACES the current data (after the seller's confirmation), all tables at once or nothing.
 */

export const BACKUP_FORMAT = 'era-intelligence-backup';
export const BACKUP_VERSION = 1;

/** Every table, in the order they are restored. */
export const BACKUP_TABLES = ['items', 'listings', 'observations', 'sales', 'events', 'analyses', 'predictions', 'decisions', 'activation', 'settings', 'purchases', 'preps', 'invoices', 'autoLog', 'expenses', 'contacts', 'dropOffPoints'] as const;
type TableName = (typeof BACKUP_TABLES)[number];

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  at: number;
  app: string;
  counts: Partial<Record<TableName, number>>;
  tables: Partial<Record<TableName, unknown[]>>;
  /** SHA-256 of JSON.stringify(tables), hex (files from before 4.2 have none: still restorable, said unsealed). */
  sha256?: string;
}

/**
 * The file's seal: SHA-256 of its tables as written. It detects a file damaged on the way (a cut download, a disk
 * error, an edit by hand) — not a forgery: whoever can change the file can recompute it. JSON.parse then
 * JSON.stringify gives back the same text for what ERA wrote, so the digest is recomputed from the parsed file.
 */
export async function backupDigest(tables: Backup['tables']): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(tables));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

export type BackupCheck = { ok: true; sealed: boolean; rows: number } | { ok: false; reason: 'CORRUPT' | 'INCOMPLETE' | 'BAD_KEYS' | 'UNSTORABLE'; table?: string };

/**
 * Before anything is erased: the seal (when the file has one), each table an array of records whose count matches
 * the one written, each record's primary key — the one this database uses for that table — present and unique
 * (a repeated key would otherwise be restored as one row, the others silently lost), and each table a value the
 * browser can store (UNSTORABLE: a function, a Symbol… which the seal does not see, JSON.stringify skipping them;
 * a file read with JSON.parse never holds one, an object handed over by code can). A table missing from an older
 * file is restored empty, as before; tables ERA does not know are ignored.
 */
export async function verifyBackup(db: EraDatabase, b: Backup): Promise<BackupCheck> {
  if (b.sha256 !== undefined && (typeof b.sha256 !== 'string' || (await backupDigest(b.tables)) !== b.sha256)) return { ok: false, reason: 'CORRUPT' };
  let rows = 0;
  for (const t of BACKUP_TABLES) {
    const list = b.tables[t];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) return { ok: false, reason: 'INCOMPLETE', table: t };
    const count = b.counts?.[t];
    if (count !== undefined && count !== list.length) return { ok: false, reason: 'INCOMPLETE', table: t };
    const keyPath = db.table(t).schema.primKey.keyPath;
    if (typeof keyPath === 'string') {
      const seen = new Set<unknown>();
      for (const r of list as Record<string, unknown>[]) {
        const k = r[keyPath];
        if (!((typeof k === 'string' && k.trim() !== '') || (typeof k === 'number' && Number.isFinite(k))) || seen.has(k)) return { ok: false, reason: 'BAD_KEYS', table: t };
        seen.add(k);
      }
    }
    // IndexedDB stores a structured clone of each record: what cannot be cloned here would only fail inside the
    // restore's transaction (rolled back, but after the seller confirmed) — refused now, before anything is offered.
    try {
      structuredClone(list);
    } catch {
      return { ok: false, reason: 'UNSTORABLE', table: t };
    }
    rows += list.length;
  }
  return { ok: true, sealed: typeof b.sha256 === 'string', rows };
}

/** `realOnly`: the automatic copies — a record marked as demo is never written to the seller's backups. */
export async function exportBackup(db: EraDatabase, appVersion: string, now = Date.now(), { realOnly = false } = {}): Promise<Backup> {
  const tables: Backup['tables'] = {};
  const counts: Backup['counts'] = {};
  await db.transaction('r', BACKUP_TABLES.map((t) => db.table(t)), async () => {
    for (const t of BACKUP_TABLES) {
      const all = await db.table(t).toArray();
      const rows = realOnly ? all.filter((r: { isDemo?: unknown }) => r?.isDemo !== true) : all;
      tables[t] = rows;
      counts[t] = rows.length;
    }
  });
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, at: now, app: appVersion, counts, tables, sha256: await backupDigest(tables) };
}

/** Reads a file's text as a backup; null with the reason when it is not one ERA can restore. */
export function parseBackup(text: string): { ok: true; backup: Backup } | { ok: false; reason: 'NOT_JSON' | 'NOT_ERA' | 'NEWER' } {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'NOT_JSON' };
  }
  const b = j as Partial<Backup>;
  if (!b || b.format !== BACKUP_FORMAT || typeof b.tables !== 'object' || b.tables === null) return { ok: false, reason: 'NOT_ERA' };
  if ((b.version ?? 0) > BACKUP_VERSION) return { ok: false, reason: 'NEWER' };
  return { ok: true, backup: b as Backup };
}

/** Replaces all local data with the backup's, in one transaction: all of it, or nothing if anything fails. */
export async function restoreBackup(db: EraDatabase, b: Backup): Promise<number> {
  // Checked again here, whoever calls: nothing is cleared for a file that would not restore whole.
  const check = await verifyBackup(db, b);
  if (!check.ok) throw new Error(`sauvegarde refusée : ${check.reason}${check.table ? ` (${check.table})` : ''}`);
  let n = 0;
  await db.transaction('rw', BACKUP_TABLES.map((t) => db.table(t)), async () => {
    for (const t of BACKUP_TABLES) {
      await db.table(t).clear();
      const rows = Array.isArray(b.tables[t]) ? (b.tables[t] as unknown[]) : [];
      if (rows.length) await db.table(t).bulkPut(rows);
      n += rows.length;
    }
  });
  return n;
}
