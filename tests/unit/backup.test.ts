import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { BACKUP_TABLES, type Backup, backupDigest, exportBackup, parseBackup, restoreBackup, verifyBackup } from '@/data/backup';
import { backupDue, backupFileName, jsonDataUrl } from '@/data/auto-backup';
import { EraDatabase } from '@/data/db';
import { generateDemoDataset } from '@/data/fixtures/demo';
import { EraRepository } from '@/data/repo';

describe('backup', () => {
  it('a full copy, restored identically into an empty browser; anything else is refused', async () => {
    const a = new EraDatabase(`t-${Math.random()}`);
    const repo = new EraRepository(a);
    const id = await repo.addItem({ title: 'Veste Carhartt M', brand: 'Carhartt', model: null, category: 'JACKET', gender: null, size: 'M', condition: 'GOOD', purchasePriceCents: 2000, purchaseDate: null, purchaseSource: null, priceCents: 6000, listedAt: null, views: 3, favorites: 1, url: null });
    await repo.recordSale(id, 5500);
    await repo.setSetting('automations', { enabled: true });
    await a.expenses.put({ id: 'e1', date: 1000, amountCents: 1250, category: 'PACKAGING', note: 'cartons' });
    const b = await exportBackup(a, '0.21.0', 1000);
    const text = JSON.stringify(b);

    const fresh = new EraDatabase(`t-${Math.random()}`);
    const parsed = parseBackup(text);
    expect(parsed.ok).toBe(true);
    await restoreBackup(fresh, (parsed as { backup: typeof b }).backup);
    expect(await fresh.items.count()).toBe(1);
    expect((await fresh.sales.toArray())[0]!.salePriceCents).toBe(5500);
    expect((await fresh.settings.get('automations'))?.value).toEqual({ enabled: true });
    expect((await fresh.expenses.get('e1'))?.amountCents).toBe(1250);

    expect(parseBackup('pas du json')).toEqual({ ok: false, reason: 'NOT_JSON' });
    expect(parseBackup('{"a":1}')).toEqual({ ok: false, reason: 'NOT_ERA' });
    expect(parseBackup(JSON.stringify({ ...b, version: 99 }))).toEqual({ ok: false, reason: 'NEWER' });
  });
});

describe('backup integrity (ERA Shield / Recovery)', () => {
  const seeded = async () => {
    const db = new EraDatabase(`t-${Math.random()}`);
    const repo = new EraRepository(db);
    const id = await repo.addItem({ title: 'Veste Carhartt M', brand: 'Carhartt', model: null, category: 'JACKET', gender: null, size: 'M', condition: 'GOOD', purchasePriceCents: 2000, purchaseDate: null, purchaseSource: null, priceCents: 6000, listedAt: null, views: 3, favorites: 1, url: null });
    await repo.recordSale(id, 5500);
    return db;
  };

  it('sealed with SHA-256; the seal survives the file round trip and a restore checks it', async () => {
    const b = await exportBackup(await seeded(), '4.2.0', 1000);
    expect(b.sha256).toMatch(/^[0-9a-f]{64}$/);
    const back = (parseBackup(JSON.stringify(b)) as { ok: true; backup: typeof b }).backup;
    expect(await verifyBackup(new EraDatabase(`t-${Math.random()}`), back)).toMatchObject({ ok: true, sealed: true });
  });

  it('a damaged file is refused before anything is erased: the data in place stays whole', async () => {
    const b = await exportBackup(await seeded(), '4.2.0', 1000);
    const target = await seeded();
    const before = await target.items.count();
    const damaged = JSON.parse(JSON.stringify(b));
    damaged.tables.items[0].title = 'changé à la main';
    expect(await verifyBackup(target, damaged)).toEqual({ ok: false, reason: 'CORRUPT' });
    await expect(restoreBackup(target, damaged)).rejects.toThrow(/CORRUPT/);
    expect(await target.items.count()).toBe(before);
    expect((await target.items.toArray())[0]!.title).toBe('Veste Carhartt M');
  });

  it('a count that does not match, a missing or repeated key: refused, named by table', async () => {
    const b = await exportBackup(await seeded(), '4.2.0', 1000);
    const db = new EraDatabase(`t-${Math.random()}`);
    type Loose = { sha256?: string; counts: Record<string, number>; tables: Record<string, Record<string, unknown>[]> };
    const unsealed = (): Loose => ({ ...(JSON.parse(JSON.stringify(b)) as Loose), sha256: undefined });
    const check = (x: Loose) => verifyBackup(db, x as unknown as typeof b);
    const cut = unsealed();
    cut.counts.items = 5;
    expect(await check(cut)).toEqual({ ok: false, reason: 'INCOMPLETE', table: 'items' });
    const twice = unsealed();
    twice.tables.items!.push({ ...twice.tables.items![0] });
    twice.counts.items = twice.tables.items!.length;
    expect(await check(twice)).toEqual({ ok: false, reason: 'BAD_KEYS', table: 'items' });
    const keyless = unsealed();
    delete keyless.tables.sales![0]!.id;
    expect(await check(keyless)).toEqual({ ok: false, reason: 'BAD_KEYS', table: 'sales' });
  });

  it('a file from before the seal, without the newest tables, still restores (legacy compatibility)', async () => {
    const b = await exportBackup(await seeded(), '1.2.0', 1000);
    const legacy = JSON.parse(JSON.stringify(b));
    delete legacy.sha256;
    delete legacy.tables.dropOffPoints;
    delete legacy.counts.dropOffPoints;
    const fresh = new EraDatabase(`t-${Math.random()}`);
    expect(await verifyBackup(fresh, legacy)).toMatchObject({ ok: true, sealed: false });
    expect(await restoreBackup(fresh, legacy)).toBeGreaterThan(0);
    expect(await fresh.items.count()).toBe(1);
  });
});

describe('restore: all of it or nothing (fault injection)', () => {
  const NOW = Date.UTC(2026, 8, 28, 12);
  type Rows = Record<string, unknown>[];
  /** A synthetic account (test data only): a demo dataset, and in every one of the 17 tables `n` rows tagged `tag`. */
  const filled = async (tag: string, seed: number, n = 3, opts: { stockCount?: number; soldCount?: number } = {}) => {
    const db = new EraDatabase(`t-${Math.random()}`);
    const ds = generateDemoDataset(NOW, { seed, ...opts });
    await db.transaction('rw', db.tables, async () => {
      await db.items.bulkPut(ds.items);
      await db.listings.bulkPut(ds.listings);
      await db.observations.bulkPut(ds.observations);
      await db.sales.bulkPut(ds.sales);
      await db.events.bulkPut(ds.events);
      await db.predictions.bulkPut(ds.predictions);
      for (const t of BACKUP_TABLES) {
        const pk = db.table(t).schema.primKey.keyPath as string;
        await db.table(t).bulkPut(Array.from({ length: n }, (_, i) => ({ [pk]: `${tag}_${t}_${i}`, tag, i, at: NOW - i })));
      }
    });
    return db;
  };
  /** Every row of every table, in key order: what "the same data" means below. */
  const snapshot = async (db: EraDatabase) => Object.fromEntries(await Promise.all(BACKUP_TABLES.map(async (t) => [t, (await db.table(t).toArray()) as Rows] as const)));
  /** The copy as the seller's file gives it back: exported, written as JSON, read again. */
  const fileOf = async (db: EraDatabase) => (parseBackup(JSON.stringify(await exportBackup(db, '4.2.0', NOW))) as { ok: true; backup: Backup }).backup;

  it('the backup covers every table of the database: none could keep old rows beside restored ones', () => {
    expect(new EraDatabase(`t-${Math.random()}`).tables.map((t) => t.name).sort()).toEqual([...BACKUP_TABLES].sort());
  });

  it('a write IndexedDB refuses in the middle of any of the 17 tables: rolled back whole, every table exactly as before', async () => {
    const small = { stockCount: 20, soldCount: 20 };
    const backup = await fileOf(await filled('new', 2, 3, small));
    for (const failing of BACKUP_TABLES) {
      const target = await filled('old', 1, 3, small);
      const before = await snapshot(target);
      for (const t of BACKUP_TABLES) expect(before[t]!.length).toBeGreaterThan(0);
      const table = target.table(failing);
      const put = table.bulkPut.bind(table);
      // The tables before this one cleared and rewritten, this one cleared and partly rewritten for real, then a row
      // IndexedDB cannot clone: the database's own DataCloneError, raised inside the restore's transaction.
      table.bulkPut = (rows: readonly object[]) => put(rows.slice(0, -1)).then(() => put([{ ...rows[rows.length - 1], unstorable: () => 0 }]));
      try {
        await expect(restoreBackup(target, backup), failing).rejects.toThrow(/could not be cloned/);
      } finally {
        table.bulkPut = put;
      }
      expect(await snapshot(target), `after a failure in ${failing}`).toStrictEqual(before);
    }
  }, 60_000);

  it('a transaction aborted after the last table was written, before it commits (a closed page): every table as before', async () => {
    const backup = await fileOf(await filled('new', 2));
    const target = await filled('old', 1);
    const before = await snapshot(target);
    const last = target.table(BACKUP_TABLES[BACKUP_TABLES.length - 1]!);
    const put = last.bulkPut.bind(last);
    // The IndexedDB transaction itself aborted from outside Dexie, as the browser does when the page goes away.
    last.bulkPut = (rows: readonly object[]) => {
      const tx = Dexie.currentTransaction!;
      return put(rows).then((k) => (tx.idbtrans.abort(), k));
    };
    try {
      await expect(restoreBackup(target, backup)).rejects.toThrow();
    } finally {
      last.bulkPut = put;
    }
    expect(await snapshot(target)).toStrictEqual(before);
  });

  it('a record IndexedDB cannot store (a function, a Symbol) is refused before anything is erased, even under a matching seal', async () => {
    const target = await filled('old', 1);
    const before = await snapshot(target);
    const withFn = await fileOf(await filled('new', 2));
    (withFn.tables.dropOffPoints as Rows)[0]!.open = () => true;
    // JSON.stringify skips a function: the seal still matches, so only the clone check sees it.
    expect(await backupDigest(withFn.tables)).toBe(withFn.sha256);
    expect(await verifyBackup(target, withFn)).toEqual({ ok: false, reason: 'UNSTORABLE', table: 'dropOffPoints' });
    await expect(restoreBackup(target, withFn)).rejects.toThrow(/UNSTORABLE \(dropOffPoints\)/);
    const withSymbol = await fileOf(await filled('new', 2));
    (withSymbol.tables.settings as Rows)[0]!.value = Symbol('x');
    expect(await verifyBackup(target, withSymbol)).toEqual({ ok: false, reason: 'UNSTORABLE', table: 'settings' });
    expect(await snapshot(target)).toStrictEqual(before);
    // What a file holds (JSON) always passes: the same copy without them restores.
    expect(await verifyBackup(target, await fileOf(await filled('new', 2)))).toMatchObject({ ok: true, sealed: true });
  });

  it('the same backup restored twice: identical tables, equal to the file, exported again under the same seal', async () => {
    const backup = await fileOf(await filled('new', 2));
    const target = await filled('old', 1);
    const n = await restoreBackup(target, backup);
    const once = await snapshot(target);
    expect(await restoreBackup(target, backup)).toBe(n);
    expect(await snapshot(target)).toStrictEqual(once);
    for (const t of BACKUP_TABLES) expect(once[t], t).toStrictEqual(backup.tables[t]);
    expect((await exportBackup(target, '4.2.0', NOW)).sha256).toBe(backup.sha256);
  });

  it('10 000 articles (synthetic) restored whole over an existing account; the time is measured, not judged', async () => {
    const backup = await fileOf(await filled('big', 5, 3, { stockCount: 6_000, soldCount: 4_000 }));
    const target = await filled('old', 1);
    let t0 = performance.now();
    expect(await verifyBackup(target, backup)).toMatchObject({ ok: true, sealed: true });
    const verifyMs = performance.now() - t0;
    t0 = performance.now();
    const n = await restoreBackup(target, backup);
    const restoreMs = performance.now() - t0;
    const counts = Object.fromEntries(await Promise.all(BACKUP_TABLES.map(async (t) => [t, await target.table(t).count()] as const)));
    expect(counts).toEqual(backup.counts);
    expect(counts.items).toBe(10_003);
    expect(n).toBe(Object.values(counts).reduce((s, c) => s + c, 0));
    console.log(`restore of ${n} rows (${counts.items} articles): verifyBackup ${Math.round(verifyMs)} ms, restoreBackup (verify included) ${Math.round(restoreMs)} ms — fake-indexeddb, Node`, JSON.stringify(counts));
  }, 180_000);
});

describe('automatic backup', () => {
  it('due when none was saved or the period has passed (an hour of slack); a dated file; a data URL that decodes back', () => {
    const day = 86_400_000;
    expect(backupDue(null, 7, 0)).toBe(true);
    expect(backupDue(0, 7, 6 * day)).toBe(false);
    expect(backupDue(0, 7, 7 * day - 1_800_000)).toBe(true);
    expect(backupDue(0, 1, day)).toBe(true);
    expect(backupFileName(Date.UTC(2026, 8, 28, 12))).toBe('ERA-sauvegardes/era-sauvegarde-2026-09-28.json');
    const text = JSON.stringify({ note: 'Veste « Harrington » — 59 €' });
    const url = jsonDataUrl(text);
    expect(url.startsWith('data:application/json;base64,')).toBe(true);
    const bin = atob(url.split(',')[1]!);
    expect(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))).toBe(text);
  });
});
