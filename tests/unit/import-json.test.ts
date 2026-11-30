import { describe, expect, it, vi } from 'vitest';
import { EraDatabase } from '@/data/db';
import { EraRepository } from '@/data/repo';
import { JSON_IMPORT_MAX_BYTES, type JsonImportParse, jsonImportMessage, parseInventoryJson } from '@/data/import-json';
import { createI18n } from '@/i18n';
import { skuOf } from '@/intelligence/listing';

const { t } = createI18n('fr');
const NOW = Date.UTC(2026, 10, 1);

const fresh = () => {
  const db = new EraDatabase(`t-${Math.random()}`);
  return { db, repo: new EraRepository(db) };
};

const article = (title: string, purchasePriceCents: number | null) => ({
  title,
  brand: 'Carhartt',
  model: null,
  category: 'JACKET' as const,
  gender: null,
  size: null,
  condition: null,
  purchasePriceCents,
  purchaseDate: null,
  purchaseSource: null,
  priceCents: null,
  listedAt: null,
  views: null,
  favorites: null,
  url: null,
});

const rowsOf = (p: JsonImportParse) => {
  if (!p.ok) throw new Error(`refused: ${jsonImportMessage(p.error, t)}`);
  return p.rows;
};

/** Every table the import could write, as stored: to prove a refusal or a re-import changed nothing. */
const snapshot = async (db: EraDatabase) => ({
  items: (await db.items.toArray()).sort((a, b) => a.id.localeCompare(b.id)),
  events: await db.events.count(),
  settings: await db.settings.toArray(),
  activation: await db.activation.toArray(),
});

describe('JSON inventory file: checked whole, before anything is written', () => {
  it('the first bad element is named (number and index) in French; nothing else is returned', () => {
    const p = parseInventoryJson(JSON.stringify([{ title: 'Veste A', costCents: 1200 }, { title: 'Veste B' }, { title: 'Veste C', costCents: 12.5 }, { title: '' }]));
    expect(p).toEqual({ ok: false, error: { code: 'ROW', index: 2, problem: 'COST_INVALID' } });
    const msg = jsonImportMessage((p as { error: Parameters<typeof jsonImportMessage>[0] }).error, t);
    expect(msg).toMatch(/^Élément n° 3 \(index 2\) : « costCents » doit être un nombre entier de centimes/);
  });

  it('each rule, with the element it fails on', () => {
    const fail = (rows: unknown[]) => {
      const p = parseInventoryJson(JSON.stringify(rows));
      return p.ok ? null : p.error;
    };
    const ok = { title: 'Jean 501' };
    expect(fail([ok, 42])).toMatchObject({ index: 1, problem: 'NOT_OBJECT' });
    expect(fail([ok, ok, [ok]])).toMatchObject({ index: 2, problem: 'NOT_OBJECT' });
    expect(fail([null])).toMatchObject({ index: 0, problem: 'NOT_OBJECT' });
    expect(fail([{ costCents: 100 }])).toMatchObject({ index: 0, problem: 'TITLE_MISSING' });
    expect(fail([{ title: '   ' }])).toMatchObject({ problem: 'TITLE_MISSING' });
    expect(fail([{ title: 7 }])).toMatchObject({ problem: 'TITLE_MISSING' });
    expect(fail([{ title: 'x'.repeat(500) }])).toBeNull();
    expect(fail([{ title: 'x'.repeat(501) }])).toMatchObject({ problem: 'TITLE_TOO_LONG' });
    for (const bad of [-1, 12.5, '1250', true, Number.MAX_SAFE_INTEGER + 1, {}]) expect(fail([ok, { title: 'B', costCents: bad }])).toMatchObject({ index: 1, problem: 'COST_INVALID' });
    expect(fail([{ title: 'B', costCents: 0 }, { title: 'C', costCents: null }])).toBeNull();
    expect(fail([{ title: 'B', id: 12 }])).toMatchObject({ problem: 'ID_INVALID' });
    expect(fail([{ title: 'B', id: '' }])).toMatchObject({ problem: 'ID_INVALID' });
    expect(fail([{ title: 'B', sku: ['E1C4G'] }])).toMatchObject({ problem: 'SKU_INVALID' });
    expect(fail([{ title: 'B', id: 'a1' }, ok, { title: 'C', id: 'a1' }])).toMatchObject({ index: 2, problem: 'ID_DUPLICATE', first: 0 });
    expect(fail([{ title: 'B', sku: 'e1c4g' }, { title: 'C', sku: 'E1C4G' }])).toMatchObject({ index: 1, problem: 'SKU_DUPLICATE', first: 0 });
    expect(fail([{ title: 'B', brand: 42 }])).toMatchObject({ problem: 'TEXT_INVALID', field: 'brand' });
    expect(fail([{ title: 'B', size: 'M'.repeat(501) }])).toMatchObject({ problem: 'TEXT_INVALID', field: 'size' });
    expect(fail([{ title: 'B', purchaseDate: 'demain' }])).toMatchObject({ problem: 'DATE_INVALID' });
    expect(fail([{ title: 'B', purchaseDate: -5 }])).toMatchObject({ problem: 'DATE_INVALID' });
    expect(fail([{ title: 'B', purchaseDate: '12/03/2024' }, { title: 'C', purchaseDate: NOW }])).toBeNull();

    expect(jsonImportMessage({ code: 'ROW', index: 4, problem: 'ID_DUPLICATE', first: 1 }, t)).toBe('Élément n° 5 (index 4) : « id » déjà utilisé par l’élément n° 2.');
    expect(jsonImportMessage({ code: 'ROW', index: 0, problem: 'TEXT_INVALID', field: 'brand' }, t)).toContain('« brand » doit être un texte');
  });

  it('the file as a whole: JSON, a list, not empty, at most 10 000 elements, at most 10 Mo; an ERA backup is sent to Réglages', () => {
    expect(parseInventoryJson('pas du json')).toEqual({ ok: false, error: { code: 'NOT_JSON' } });
    expect(parseInventoryJson('{"items":[]}')).toEqual({ ok: false, error: { code: 'NOT_LIST' } });
    expect(parseInventoryJson(JSON.stringify({ format: 'era-intelligence-backup', tables: {} }))).toEqual({ ok: false, error: { code: 'BACKUP' } });
    expect(parseInventoryJson('[]')).toEqual({ ok: false, error: { code: 'EMPTY' } });
    const many = JSON.stringify(Array.from({ length: 10_001 }, (_, k) => ({ title: `Article synthétique ${k}` })));
    expect(parseInventoryJson(many)).toEqual({ ok: false, error: { code: 'TOO_MANY', rows: 10_001 } });
    expect(jsonImportMessage({ code: 'TOO_MANY', rows: 10_001 }, t)).toMatch(/^10\s001 articles : 10\s000 au plus par fichier\.$/);
    // Over 10 Mo once encoded (« é » is 2 bytes): refused before parsing.
    const big = `[{"title":"${'é'.repeat(JSON_IMPORT_MAX_BYTES / 2)}"}]`;
    expect(big.length).toBeLessThan(JSON_IMPORT_MAX_BYTES);
    expect(parseInventoryJson(big)).toEqual({ ok: false, error: { code: 'TOO_BIG' } });
    expect(jsonImportMessage({ code: 'TOO_BIG' }, t)).toBe('Le fichier dépasse 10 Mo.');
  });

  it('fields ERA does not know are ignored; CSV mappings are reused for category and condition', () => {
    const [r] = rowsOf(parseInventoryJson(JSON.stringify([{ title: ' Veste Carhartt Detroit M ', id: 'x1', costCents: 2500, purchasePriceCents: 9999, color: 'bleu', nested: { a: 1 }, condition: 'Très bon état', brand: 'Sans marque' }])));
    expect(Object.keys(r!).sort()).toEqual(['brand', 'category', 'categoryGiven', 'condition', 'costCents', 'id', 'index', 'model', 'purchaseDate', 'purchaseSource', 'size', 'sku', 'title']);
    expect(r).toMatchObject({ title: 'Veste Carhartt Detroit M', id: 'x1', costCents: 2500, category: 'JACKET', categoryGiven: false, condition: 'VERY_GOOD', brand: null });
  });
});

describe('JSON inventory merged into the stock (one transaction)', () => {
  it('a known cost is never emptied; an unknown one is filled; a different one is a conflict and ERA’s is kept', async () => {
    const { db, repo } = fresh();
    const known = await repo.addItem(article('Veste Carhartt Detroit M', 1800), NOW - 1000);
    const unknown = await repo.addItem(article('Jean Levi’s 501 W32', null), NOW - 900);
    const conflict = await repo.addItem(article('Sweat Nike vintage L', 1500), NOW - 800);
    const knownBefore = await db.items.get(known);
    const events = await db.events.count();

    const file = [
      { title: 'Veste Carhartt Detroit M', costCents: null },
      { title: 'jean levis 501 w32', costCents: 1250 },
      { title: 'Sweat Nike Vintage L', costCents: 2500 },
    ];
    const r = await repo.mergeInventory(rowsOf(parseInventoryJson(JSON.stringify(file))), NOW);
    expect(r).toEqual({ created: 0, updated: 1, unchanged: 2, conflicts: [{ index: 2, itemId: conflict, title: 'Sweat Nike vintage L', keptCents: 1500, fileCents: 2500 }] });

    expect(await db.items.get(known)).toEqual(knownBefore);
    const filled = await db.items.get(unknown);
    expect(filled).toMatchObject({ purchasePriceCents: 1250, updatedAt: NOW, meta: { purchasePriceCents: { p: 'USER_PROVIDED', at: NOW } } });
    expect((await db.items.get(conflict))!.purchasePriceCents).toBe(1500);
    // One COST_ENTERED for the cost filled, nothing for the others.
    expect(await db.events.count()).toBe(events + 1);
    expect((await db.events.where('inventoryItemId').equals(unknown).toArray()).map((e) => e.type)).toContain('COST_ENTERED');
    expect(await db.items.count()).toBe(3);
  });

  it('importing the same file twice: the second time changes nothing (no duplicate, no event, no new date)', async () => {
    const { db, repo } = fresh();
    await repo.addItem(article('Veste Carhartt Detroit M', null), NOW - 1000);
    const file = JSON.stringify([
      { id: 'local-1', title: 'Veste Carhartt Detroit M', costCents: 2000, size: 'M' },
      { id: 'local-2', title: 'Chemise Ralph Lauren XL', costCents: 900 },
      { id: 'local-3', title: 'Chemise sans coût connu' },
      { id: 'local-4', title: 'Jean 501', costCents: 1000 },
      { id: 'local-5', title: 'Jean 501', costCents: 2000 },
    ]);
    const first = await repo.mergeInventory(rowsOf(parseInventoryJson(file)), NOW);
    expect(first).toMatchObject({ created: 4, updated: 1, unchanged: 0, conflicts: [] });
    expect(await db.items.count()).toBe(5);
    const created = (await db.items.toArray()).find((i) => i.title === 'Chemise Ralph Lauren XL')!;
    expect(created).toMatchObject({ brand: 'Ralph Lauren', category: 'SHIRT', status: 'DRAFT', purchasePriceCents: 900, isDemo: false, meta: { brand: { p: 'INFERRED' }, purchasePriceCents: { p: 'USER_PROVIDED' } } });
    expect((await db.items.toArray()).find((i) => i.title === 'Chemise sans coût connu')).toMatchObject({ purchasePriceCents: null, brand: 'Inconnue' });
    expect(await repo.getSetting('dataMode', 'empty')).toBe('real');
    expect(await db.activation.get('inventory_imported')).toBeDefined();

    const before = await snapshot(db);
    const second = await repo.mergeInventory(rowsOf(parseInventoryJson(file)), NOW + 60_000);
    expect(second).toEqual({ created: 0, updated: 0, unchanged: 5, conflicts: [] });
    expect(await snapshot(db)).toEqual(before);
  });

  it('several articles with the same title: each element finds its own (same cost first), never a false conflict', async () => {
    const { db, repo } = fresh();
    const a = await repo.addItem(article('Jean 501', 2000), NOW - 1000);
    const b = await repo.addItem(article('Jean 501', null), NOW - 900);
    const r = await repo.mergeInventory(rowsOf(parseInventoryJson(JSON.stringify([{ title: 'Jean 501', costCents: 1000 }, { title: 'Jean 501', costCents: 2000 }]))), NOW);
    expect(r).toMatchObject({ created: 0, updated: 1, unchanged: 1, conflicts: [] });
    expect((await db.items.get(a))!.purchasePriceCents).toBe(2000);
    expect((await db.items.get(b))!.purchasePriceCents).toBe(1000);
    // A third « Jean 501 » in the file is another article: created, not merged into one already matched.
    const r2 = await repo.mergeInventory(rowsOf(parseInventoryJson(JSON.stringify([{ title: 'Jean 501', costCents: 1000 }, { title: 'Jean 501', costCents: 2000 }, { title: 'Jean 501' }]))), NOW);
    expect(r2).toMatchObject({ created: 1, updated: 0, unchanged: 2, conflicts: [] });
    expect(await db.items.count()).toBe(3);
  });

  it('matched by ERA’s own keys first: the article’s id, then its reference (sku), whatever the title', async () => {
    const { db, repo } = fresh();
    const x = await repo.addItem(article('Veste Carhartt Detroit M', null), NOW - 1000);
    const y = await repo.addItem(article('Sweat Nike vintage L', null), NOW - 900);
    const r = await repo.mergeInventory(
      rowsOf(parseInventoryJson(JSON.stringify([{ id: x, title: 'Titre changé ailleurs', costCents: 700 }, { sku: skuOf(y).toLowerCase(), title: 'Autre titre', costCents: 800, brand: 'Nike', model: 'ACG' }]))),
      NOW,
    );
    expect(r).toMatchObject({ created: 0, updated: 2 });
    expect(await db.items.get(x)).toMatchObject({ title: 'Veste Carhartt Detroit M', purchasePriceCents: 700 });
    // Unknown fields are filled, known ones never overwritten (the brand was already Carhartt here).
    expect(await db.items.get(y)).toMatchObject({ title: 'Sweat Nike vintage L', purchasePriceCents: 800, model: 'ACG', brand: 'Carhartt' });
  });

  it('demo articles are never matched nor touched; the demo mode stays', async () => {
    const { db, repo } = fresh();
    const id = await repo.addItem(article('Veste Carhartt Detroit M', 1800), NOW - 1000);
    await db.items.put({ ...(await db.items.get(id))!, isDemo: true });
    await repo.setSetting('dataMode', 'demo');
    const demo = await db.items.get(id);
    const r = await repo.mergeInventory(rowsOf(parseInventoryJson(JSON.stringify([{ id, title: 'Veste Carhartt Detroit M', costCents: 2500 }]))), NOW);
    expect(r).toMatchObject({ created: 1, updated: 0, conflicts: [] });
    expect(await db.items.get(id)).toEqual(demo);
    const real = (await db.items.toArray()).filter((i) => !i.isDemo);
    expect(real).toHaveLength(1);
    expect(real[0]).toMatchObject({ purchasePriceCents: 2500 });
    expect(real[0]!.id).not.toBe(id);
    expect(await repo.getSetting('dataMode', 'empty')).toBe('demo');
  });

  it('atomic: a refused file writes nothing, and a failure during the write leaves the stock as it was', async () => {
    const { db, repo } = fresh();
    await repo.addItem(article('Jean 501', null), NOW - 1000);
    const before = await snapshot(db);
    // Refused at the check: the stock is never reached.
    const refused = parseInventoryJson(JSON.stringify([{ title: 'Jean 501', costCents: 1000 }, { title: 'Nouvelle veste', costCents: 500 }, { title: 'Pull', costCents: -3 }]));
    expect(refused.ok).toBe(false);
    expect(await snapshot(db)).toEqual(before);
    // The items are written, then the events fail: everything is rolled back, the cost filled included.
    const spy = vi.spyOn(db.events, 'bulkPut').mockRejectedValueOnce(new Error('disque plein'));
    await expect(repo.mergeInventory(rowsOf(parseInventoryJson(JSON.stringify([{ title: 'Jean 501', costCents: 1000 }, { title: 'Nouvelle veste', costCents: 500 }]))), NOW)).rejects.toThrow('disque plein');
    spy.mockRestore();
    expect(await snapshot(db)).toEqual(before);
  });

  it('a synthetic file of 10 000 elements is accepted, merged in one go, and re-imported without a duplicate', async () => {
    const { db, repo } = fresh();
    // Synthetic test rows (not real articles): every third with no known cost.
    const file = JSON.stringify(Array.from({ length: 10_000 }, (_, k) => ({ id: `syn-${k}`, title: `Article synthétique n° ${k}`, ...(k % 3 ? { costCents: 100 + k } : {}), extra: 'ignoré' })));
    const p = parseInventoryJson(file);
    expect(p.ok && p.rows.length).toBe(10_000);
    const first = await repo.mergeInventory(rowsOf(p), NOW);
    expect(first).toMatchObject({ created: 10_000, updated: 0, unchanged: 0, conflicts: [] });
    expect(await db.items.count()).toBe(10_000);
    expect(await db.items.filter((i) => i.purchasePriceCents === null).count()).toBe(3334);
    const second = await repo.mergeInventory(rowsOf(parseInventoryJson(file)), NOW + 1);
    expect(second).toMatchObject({ created: 0, updated: 0, unchanged: 10_000, conflicts: [] });
    expect(await db.items.count()).toBe(10_000);
  }, 60_000);
});
