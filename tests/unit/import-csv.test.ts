import { describe, expect, it } from 'vitest';
import { formatPrice, readCents } from '@/data/adapters/vinted/edit-form';
import { EraDatabase } from '@/data/db';
import { csvInventoryRows, mapCsv, parseCsv } from '@/data/import-csv';
import { EraRepository } from '@/data/repo';
import { skuOf } from '@/intelligence/listing';

const NOW = Date.UTC(2026, 10, 1);
const fresh = () => {
  const db = new EraDatabase(`t-${Math.random()}`);
  return { db, repo: new EraRepository(db) };
};
const sheet = (text: string) => csvInventoryRows(mapCsv(parseCsv(text)).items);
const stored = async (db: EraDatabase) => ({
  items: (await db.items.toArray()).sort((a, b) => a.id.localeCompare(b.id)),
  listings: (await db.listings.toArray()).sort((a, b) => a.id.localeCompare(b.id)),
  events: await db.events.count(),
});

describe('CSV import (a spreadsheet of articles)', () => {
  it('French Excel: « ; », quotes, a line without title or brand skipped, costs never guessed', () => {
    const rows = parseCsv('Titre;Marque;État;Prix achat;Prix;Statut\r\n"Veste ""Harrington"" M";Ralph Lauren;Très bon état;18,50;59;En ligne\r\n;Nike;;;;\r\nJean 501;Levi’s;;;30;brouillon\r\n');
    expect(rows[1]![0]).toBe('Veste "Harrington" M');
    const { items, skipped } = mapCsv(rows);
    expect(skipped).toBe(1);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ title: 'Veste "Harrington" M', brand: 'Ralph Lauren', category: 'JACKET', condition: 'VERY_GOOD', purchasePriceCents: 1850, priceCents: 5900, status: 'LISTED' });
    expect(items[1]).toMatchObject({ category: 'JEANS', purchasePriceCents: null, status: 'DRAFT' });
  });

  it('a comma-separated file works the same', () => {
    const { items } = mapCsv(parseCsv('title,brand,price\nSweat,Nike,25\n'));
    expect(items[0]).toMatchObject({ title: 'Sweat', brand: 'Nike', priceCents: 2500 });
  });
});

describe('CSV import merged into the stock (the same merge as a JSON inventory)', () => {
  // Test fixture only: made-up articles, as a seller's spreadsheet would list them.
  const SHEET = 'Titre;Marque;Prix achat;Prix;Vues;Statut\r\nVeste Harrington M;Baracuta;18,50;59;12;En ligne\r\nJean 501 W32;Levi’s;;;;brouillon\r\n';

  it('a line with a price becomes a listed article with its listing; without one, a draft — in one transaction', async () => {
    const { db, repo } = fresh();
    const r = await repo.mergeInventory(sheet(SHEET), NOW);
    expect(r).toEqual({ created: 2, updated: 0, unchanged: 0, conflicts: [] });
    const { items, listings } = await stored(db);
    const veste = items.find((i) => i.title === 'Veste Harrington M')!;
    expect(veste).toMatchObject({ brand: 'Baracuta', status: 'LISTED', purchasePriceCents: 1850 });
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({ inventoryItemId: veste.id, priceCents: 5900, views: 12, status: 'ACTIVE', isDemo: false });
    expect(items.find((i) => i.title === 'Jean 501 W32')).toMatchObject({ status: 'DRAFT', purchasePriceCents: null });
    expect(await repo.getSetting('dataMode', 'empty')).toBe('real');
  });

  it('the same sheet imported twice adds nothing: no second article, listing or event', async () => {
    const { db, repo } = fresh();
    await repo.mergeInventory(sheet(SHEET), NOW);
    const before = await stored(db);
    const again = await repo.mergeInventory(sheet(SHEET), NOW + 60_000);
    expect(again).toEqual({ created: 0, updated: 0, unchanged: 2, conflicts: [] });
    expect(await stored(db)).toEqual(before);
  });

  it('a later sheet fills an unknown cost, never replaces a known one (conflict reported), never touches a listing', async () => {
    const { db, repo } = fresh();
    await repo.mergeInventory(sheet(SHEET), NOW);
    const listingBefore = (await stored(db)).listings;
    const r = await repo.mergeInventory(sheet('Titre;Marque;Prix achat;Prix\nVeste Harrington M;Baracuta;25;99\nJean 501 W32;Levi’s;9;30\n'), NOW + 1);
    expect(r.created).toBe(0);
    expect(r.updated).toBe(1);
    expect(r.conflicts).toEqual([expect.objectContaining({ title: 'Veste Harrington M', keptCents: 1850, fileCents: 2500 })]);
    const { items, listings } = await stored(db);
    expect(items.find((i) => i.title === 'Veste Harrington M')!.purchasePriceCents).toBe(1850);
    expect(items.find((i) => i.title === 'Jean 501 W32')!.purchasePriceCents).toBe(900);
    // ERA's listing is the Vinted import's to observe: the sheet's 99 € and the jean's 30 € create nothing.
    expect(listings).toEqual(listingBefore);
  });

  it('a « Référence » column matches by ERA’s reference, whatever the title says now', async () => {
    const { db, repo } = fresh();
    await repo.mergeInventory(sheet('Titre;Marque\nPull marin;Saint James\n'), NOW);
    const [pull] = await db.items.toArray();
    const r = await repo.mergeInventory(sheet(`Titre;Marque;Référence;Prix achat\nPull marinière Saint James L;Saint James;${skuOf(pull!.id).toLowerCase()};12\n`), NOW + 1);
    expect(r).toMatchObject({ created: 0, updated: 1 });
    expect(await db.items.count()).toBe(1);
    expect((await db.items.get(pull!.id))!.purchasePriceCents).toBe(1200);
  });
});

describe('price typed into Vinted’s edit form', () => {
  it('whole euros without decimals, cents with a comma; read back from what the field shows', () => {
    expect(formatPrice(5900)).toBe('59');
    expect(formatPrice(5950)).toBe('59,50');
    expect(readCents('59,50 €')).toBe(5950);
    expect(readCents('€59.00')).toBe(5900);
    expect(readCents('')).toBeNull();
    // Thousands separators, as Vinted or a browser may write them.
    expect(readCents('1 234,50 €')).toBe(123450);
    expect(readCents('1.234,50')).toBe(123450);
    expect(readCents('1.234')).toBe(123400);
    expect(readCents('12.5')).toBe(1250);
  });
});
