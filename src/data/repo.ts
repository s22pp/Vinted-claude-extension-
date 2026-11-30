import {
  type ActivationEventName,
  type Category,
  type Condition,
  type DomainEvent,
  type Gender,
  type InventoryItem,
  type ItemStatus,
  type Listing,
  type PricePrediction,
  type Prep,
  type RefundReason,
  type Sale,
  newPrep,
  validItem,
  cleanStorage,
} from '@/domain/entities';
import { type Cents, eurText } from '@/domain/money';
import { DAY } from '@/domain/time';
import { isLiveListing, listingStatusOf } from '@/domain/status';
import { type ComparableAnalysis, type ComparableSubject, WIDEN_BELOW, analyzeComparables, brandFromResults, buildQueries, widerQueries } from '@/intelligence/comparables';
import { brandDisplay, brandInTitle, isUnknownBrand, normalizeText } from '@/intelligence/normalize';
import { skuOf } from '@/intelligence/listing';
import { relistTitle } from '@/intelligence/workshop';
import type { LotLine } from '@/intelligence/lot';
import { resolvePrediction } from '@/intelligence/learning';
import type { MarketplaceAdapter, SearchResult } from './adapters/marketplace';
import { type EraDatabase, type InvoiceRow, db as defaultDb, uid } from './db';
import type { JsonInventoryRow } from './import-json';

export type DataMode = 'empty' | 'demo' | 'real';

/** What an inventory file did. created + updated + unchanged = the file's elements; conflicts are among the matched. */
export interface InventoryMergeResult {
  created: number;
  /** Matched, and something ERA did not know was filled (a cost, a brand, a size…). */
  updated: number;
  /** Matched, nothing to change. */
  unchanged: number;
  /** A cost in the file differs from the one ERA has: ERA's is kept, the file's ignored, the seller decides. */
  conflicts: { index: number; itemId: string; title: string; keptCents: number; fileCents: number }[];
}

export class EraRepository {
  constructor(readonly db: EraDatabase = defaultDb) {}

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.settings.get(key);
    return row === undefined ? fallback : (row.value as T);
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.db.settings.put({ key, value });
  }

  /** Local-only activation tracking. First occurrence wins; nothing leaves the device. */
  async track(name: ActivationEventName, at = Date.now()): Promise<void> {
    const exists = await this.db.activation.get(name);
    if (!exists) await this.db.activation.put({ name, at });
    const required: ActivationEventName[] = ['inventory_imported', 'first_cost_entered', 'first_market_analysis', 'first_buy_analysis', 'first_sale_tracked'];
    if (name !== 'activation_completed') {
      const done = await this.db.activation.bulkGet(required);
      if (done.every(Boolean) && !(await this.db.activation.get('activation_completed'))) {
        await this.db.activation.put({ name: 'activation_completed', at });
      }
    }
  }

  private event(e: Omit<DomainEvent, 'id' | 'isDemo'> & { isDemo?: boolean }): DomainEvent {
    return { id: uid('ev'), isDemo: false, ...e };
  }

  async loadDemo(now = Date.now()): Promise<void> {
    // Demo fixtures are loaded only when the demo is asked for.
    const [{ generateDemoDataset }, { DemoMarketplaceAdapter }] = await Promise.all([import('./fixtures/demo'), import('./adapters/demo-adapter')]);
    const ds = generateDemoDataset(now);
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.observations, this.db.sales, this.db.events, this.db.predictions], async () => {
      await this.db.items.bulkPut(ds.items);
      await this.db.listings.bulkPut(ds.listings);
      await this.db.observations.bulkPut(ds.observations);
      await this.db.sales.bulkPut(ds.sales);
      await this.db.events.bulkPut(ds.events);
      // Resolve demo predictions against demo sales so the learning loop has history.
      const saleByItem = new Map(ds.sales.filter((s) => s.status === 'COMPLETED').map((s) => [s.inventoryItemId, s]));
      await this.db.predictions.bulkPut(
        ds.predictions.map((p) => {
          const s = saleByItem.get(p.inventoryItemId);
          return s ? { ...p, resolved: resolvePrediction(p, s) } : p;
        }),
      );
    });
    // Most demo items come with a (demo) market analysis of varying age, like a seller who has used ERA for a while.
    const adapter = new DemoMarketplaceAdapter();
    const listed = ds.listings.filter((l) => l.status === 'ACTIVE' || l.status === 'RESERVED');
    const byItem = new Map(ds.items.map((i) => [i.id, i]));
    for (const [k, l] of listed.entries()) {
      if (k % 4 === 3) continue;
      const it = byItem.get(l.inventoryItemId)!;
      const subject = { title: it.title, brand: it.brand, model: it.model, category: it.category, gender: it.gender, size: it.size, condition: it.condition, material: it.material, era: it.era, priceCents: l.priceCents };
      const queries = buildQueries(subject);
      const results: SearchResult[] = [];
      for (const q of queries) results.push(await adapter.searchComparables(q));
      const at = now - ((k * 7) % 20) * DAY;
      const analysis = analyzeComparables(subject, results, { queries: queries.map((q) => q.text), source: 'DEMO', now: at });
      await this.db.analyses.put({ id: `analysis_${it.id}`, inventoryItemId: it.id, at, analysis, isDemo: true });
    }
    await this.setSetting('dataMode', 'demo');
  }

  /** Demo records still in the database (articles and sales marked isDemo), whatever the mode says. */
  async demoCount(): Promise<number> {
    return (await this.db.items.filter((i) => !!i.isDemo).count()) + (await this.db.sales.filter((x) => !!x.isDemo).count());
  }

  /**
   * Every demo record goes: articles, listings, sales (and so their parcels), events, forecasts, observations, sheets,
   * analyses, invoices — and what the seller made from them in the demo: lots of demo articles, Radar scans of the demo
   * market. The seller's own records and settings stay.
   */
  async clearDemo(): Promise<void> {
    const tables = [this.db.items, this.db.listings, this.db.sales, this.db.events, this.db.predictions] as const;
    await this.db.transaction('rw', [...tables, this.db.observations, this.db.analyses, this.db.preps, this.db.invoices], async () => {
      const demoItemIds = (await this.db.items.filter((i) => i.isDemo).primaryKeys()) as string[];
      const demoSaleIds = (await this.db.sales.filter((x) => x.isDemo).primaryKeys()) as string[];
      await this.db.invoices.where('saleId').anyOf(demoSaleIds).delete();
      for (const t of tables) await (t as typeof this.db.items).filter((x: { isDemo?: boolean }) => !!x.isDemo).delete();
      await this.db.observations.where('inventoryItemId').anyOf(demoItemIds).delete();
      await this.db.preps.where('itemId').anyOf(demoItemIds).delete();
      await this.db.analyses.filter((a) => a.isDemo).delete();
    });
    const lots = await this.getSetting<{ itemIds: string[] }[]>('saleLots', []);
    if (lots.length) {
      const ids = new Set((await this.db.items.toCollection().primaryKeys()) as string[]);
      await this.setSetting('saleLots', lots.filter((l) => l.itemIds.every((id) => ids.has(id))));
    }
    const scans = await this.getSetting<Record<string, { demo?: boolean }>>('radarLast', {});
    if (Object.values(scans).some((x) => x?.demo)) await this.setSetting('radarLast', Object.fromEntries(Object.entries(scans).filter(([, x]) => !x?.demo)));
    const count = await this.db.items.count();
    await this.setSetting('dataMode', count > 0 ? 'real' : 'empty');
  }

  /** Where the piece is stored at home; empty = none. Saved at once (the item page's inline field, the stock). */
  async setStorageLocation(itemId: string, raw: string | null, now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) return;
    const storageLocation = cleanStorage(raw);
    await this.db.items.put(validItem({ ...item, storageLocation, updatedAt: now }));
  }

  async addItem(input: {
    title: string;
    brand: string;
    model: string | null;
    category: Category;
    gender: Gender | null;
    size: string | null;
    condition: Condition | null;
    purchasePriceCents: Cents | null;
    purchaseDate: number | null;
    purchaseSource: string | null;
    priceCents: Cents | null;
    listedAt: number | null;
    views: number | null;
    favorites: number | null;
    url: string | null;
    status?: ItemStatus | null;
    storageLocation?: string | null;
  }, now = Date.now()): Promise<string> {
    const id = uid('item');
    const status: ItemStatus = input.status ?? (input.priceCents !== null ? 'LISTED' : 'DRAFT');
    const item: InventoryItem = validItem({
      id,
      title: input.title,
      brand: input.brand,
      model: input.model,
      category: input.category,
      gender: input.gender,
      size: input.size,
      condition: input.condition,
      material: null,
      era: null,
      photoUrl: null,
      purchasePriceCents: input.purchasePriceCents,
      costDetail: null,
      purchaseDate: input.purchaseDate,
      purchaseSource: input.purchaseSource,
      status,
      createdAt: now,
      updatedAt: now,
      meta: input.purchasePriceCents !== null ? { purchasePriceCents: { p: 'USER_PROVIDED', at: now } } : {},
      ...(cleanStorage(input.storageLocation) ? { storageLocation: cleanStorage(input.storageLocation) } : {}),
      isDemo: false,
    });
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.events, this.db.settings], async () => {
      await this.db.items.put(item);
      await this.db.events.put(
        this.event({ type: 'ITEM_ACQUIRED', at: input.purchaseDate ?? now, inventoryItemId: id, listingId: null, data: { cost: input.purchasePriceCents }, provenance: 'USER_PROVIDED' }),
      );
      if (input.priceCents !== null) {
        const listing: Listing = {
          id: uid('listing'),
          inventoryItemId: id,
          platform: 'vinted',
          platformListingId: null,
          url: input.url,
          title: input.title,
          priceCents: input.priceCents,
          views: input.views,
          favorites: input.favorites,
          listedAt: input.listedAt ?? now,
          removedAt: null,
          soldAt: status === 'SOLD' ? now : null,
          status: status === 'DRAFT' ? 'ACTIVE' : listingStatusOf(status),
          lastObservedAt: input.views !== null ? now : null,
          isDemo: false,
        };
        await this.db.listings.put(listing);
        await this.db.events.put(
          this.event({ type: 'LISTING_PUBLISHED', at: listing.listedAt, inventoryItemId: id, listingId: listing.id, data: { price: input.priceCents }, provenance: 'USER_PROVIDED' }),
        );
      }
      const mode = await this.getSetting<DataMode>('dataMode', 'empty');
      if (mode === 'empty') await this.setSetting('dataMode', 'real');
    });
    await this.track('inventory_imported');
    if (input.purchasePriceCents !== null) await this.track('first_cost_entered');
    return id;
  }

  /**
   * An inventory file (import-json) merged into the stock, in ONE transaction: all of it or nothing. Each element is
   * matched — never a second copy of an article — the way ERA already recognises its articles:
   *  1. ERA's own keys: the article's id, then its reference (skuOf, the « E1C4G » the Vinted import links by) when
   *     only one article carries it;
   *  2. then the exact title (normalizeText, as the Vinted import matches sold orders), one article per element. The
   *     same title several times (three « Jean 501 »): an element with a cost goes first to the article with that same
   *     cost, then to one whose cost is unknown, then the rest in the order the articles were created.
   * Demo articles are never matched nor touched. On a matched article only what ERA does not know is filled: a known
   * cost is never emptied by an element without one, nor replaced by a different one (a conflict, reported, ERA's
   * kept). Importing the same file again changes nothing.
   */
  async mergeInventory(rows: readonly JsonInventoryRow[], now = Date.now()): Promise<InventoryMergeResult> {
    const result: InventoryMergeResult = { created: 0, updated: 0, unchanged: 0, conflicts: [] };
    let costWritten = false;
    // Activation tracking inside too: a failure anywhere leaves nothing written, as the seller is told.
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.events, this.db.settings, this.db.activation], async () => {
      const real = (await this.db.items.filter((i) => !i.isDemo).toArray()).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const groupBy = (key: (i: InventoryItem) => string) => {
        const m = new Map<string, InventoryItem[]>();
        for (const i of real) {
          const k = key(i);
          const g = m.get(k);
          if (g) g.push(i);
          else m.set(k, [i]);
        }
        return m;
      };
      const byId = new Map(real.map((i) => [i.id, i]));
      const bySku = groupBy((i) => skuOf(i.id));
      const byTitle = groupBy((i) => normalizeText(i.title));
      const taken = new Set<string>();
      const match: (InventoryItem | undefined)[] = rows.map(() => undefined);
      const take = (k: number, it: InventoryItem | undefined) => {
        if (match[k] || !it || taken.has(it.id)) return;
        taken.add(it.id);
        match[k] = it;
      };
      for (const [k, r] of rows.entries()) if (r.id) take(k, byId.get(r.id));
      for (const [k, r] of rows.entries()) {
        const same = r.sku ? bySku.get(r.sku.toUpperCase()) : undefined;
        if (same?.length === 1) take(k, same[0]);
      }
      const titleKeys = rows.map((r) => normalizeText(r.title));
      const byTitleWhere = (k: number, ok: (i: InventoryItem) => boolean) => take(k, byTitle.get(titleKeys[k]!)?.find((i) => !taken.has(i.id) && ok(i)));
      for (const [k, r] of rows.entries()) if (r.costCents !== null) byTitleWhere(k, (i) => i.purchasePriceCents === r.costCents);
      for (const [k, r] of rows.entries()) if (r.costCents !== null) byTitleWhere(k, (i) => i.purchasePriceCents === null);
      for (const k of rows.keys()) byTitleWhere(k, () => true);

      const puts: InventoryItem[] = [];
      const listings: Listing[] = [];
      const events: DomainEvent[] = [];
      for (const [k, r] of rows.entries()) {
        const it = match[k];
        if (!it) {
          const id = uid('item');
          const guess = r.brand ? null : brandInTitle(r.title);
          // A spreadsheet line with a price is a listed article, as « Ajouter » makes it (addItem); else a draft.
          const l = r.listing;
          const status: ItemStatus = l ? (l.status ?? (l.priceCents !== null ? 'LISTED' : 'DRAFT')) : 'DRAFT';
          puts.push(
            validItem({
              id,
              title: r.title,
              brand: r.brand ?? (guess ? brandDisplay(guess) : 'Inconnue'),
              model: r.model,
              category: r.category,
              gender: null,
              size: r.size,
              condition: r.condition,
              material: null,
              era: null,
              photoUrl: null,
              purchasePriceCents: r.costCents,
              costDetail: null,
              purchaseDate: r.purchaseDate,
              purchaseSource: r.purchaseSource,
              status,
              createdAt: now,
              updatedAt: now,
              meta: {
                brand: { p: r.brand ? 'USER_PROVIDED' : guess ? 'INFERRED' : 'UNKNOWN', at: now },
                category: { p: r.categoryGiven ? 'USER_PROVIDED' : 'INFERRED', at: now },
                ...(r.costCents !== null ? { purchasePriceCents: { p: 'USER_PROVIDED' as const, at: now } } : {}),
              },
              isDemo: false,
            }),
          );
          events.push(this.event({ type: 'ITEM_ACQUIRED', at: r.purchaseDate ?? now, inventoryItemId: id, listingId: null, data: { cost: r.costCents }, provenance: 'USER_PROVIDED' }));
          if (l && l.priceCents !== null) {
            const listing: Listing = {
              id: uid('listing'),
              inventoryItemId: id,
              platform: 'vinted',
              platformListingId: null,
              url: l.url,
              title: r.title,
              priceCents: l.priceCents,
              views: l.views,
              favorites: l.favorites,
              listedAt: l.listedAt ?? now,
              removedAt: null,
              soldAt: status === 'SOLD' ? now : null,
              status: status === 'DRAFT' ? 'ACTIVE' : listingStatusOf(status),
              lastObservedAt: l.views !== null ? now : null,
              isDemo: false,
            };
            listings.push(listing);
            events.push(this.event({ type: 'LISTING_PUBLISHED', at: listing.listedAt, inventoryItemId: id, listingId: listing.id, data: { price: l.priceCents }, provenance: 'USER_PROVIDED' }));
          }
          result.created++;
          if (r.costCents !== null) costWritten = true;
          continue;
        }
        const patch: Partial<InventoryItem> = {};
        const meta = { ...it.meta };
        const known = it.purchasePriceCents;
        if (r.costCents !== null && known === null) {
          // Unknown until now: the file's cost fills it, as if typed (the total replaces no breakdown: there is none).
          Object.assign(patch, { purchasePriceCents: r.costCents, costDetail: null });
          meta.purchasePriceCents = { p: 'USER_PROVIDED', at: now };
          events.push(this.event({ type: 'COST_ENTERED', at: now, inventoryItemId: it.id, listingId: null, data: { cost: r.costCents, source: 'json_import' }, provenance: 'USER_PROVIDED' }));
          costWritten = true;
        } else if (r.costCents !== null && known !== null && known !== r.costCents) {
          result.conflicts.push({ index: r.index, itemId: it.id, title: it.title, keptCents: known, fileCents: r.costCents });
        }
        // Everything else, only where ERA knows nothing yet (never overwritten).
        if (r.brand && isUnknownBrand(it.brand)) {
          patch.brand = r.brand;
          meta.brand = { p: 'USER_PROVIDED', at: now };
        }
        if (r.model && !it.model) patch.model = r.model;
        if (r.size && !it.size) patch.size = r.size;
        if (r.condition && !it.condition) patch.condition = r.condition;
        if (r.purchaseDate !== null && it.purchaseDate === null) patch.purchaseDate = r.purchaseDate;
        if (r.purchaseSource && !it.purchaseSource) patch.purchaseSource = r.purchaseSource;
        if (Object.keys(patch).length) {
          puts.push({ ...it, ...patch, meta, updatedAt: now });
          result.updated++;
        } else result.unchanged++;
      }
      if (puts.length) await this.db.items.bulkPut(puts);
      if (listings.length) await this.db.listings.bulkPut(listings);
      if (events.length) await this.db.events.bulkPut(events);
      if (result.created && (await this.getSetting<DataMode>('dataMode', 'empty')) === 'empty') await this.setSetting('dataMode', 'real');
      if (result.created) await this.track('inventory_imported', now);
      if (costWritten) await this.track('first_cost_entered', now);
    });
    return result;
  }

  async setPurchasePrice(itemId: string, cents: Cents | null, now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) throw new Error(`Unknown item ${itemId}`);
    await this.db.items.put({
      ...item,
      purchasePriceCents: cents,
      // A total typed by the seller replaces any breakdown.
      costDetail: null,
      updatedAt: now,
      meta: { ...item.meta, purchasePriceCents: { p: cents === null ? 'UNKNOWN' : 'USER_PROVIDED', at: now } },
    });
    if (cents !== null) {
      await this.db.events.put(this.event({ type: 'COST_ENTERED', at: now, inventoryItemId: itemId, listingId: null, data: { cost: cents }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }));
      await this.track('first_cost_entered');
    }
  }

  async updatePrice(itemId: string, cents: Cents, now = Date.now(), provenance: DomainEvent['provenance'] = 'USER_PROVIDED'): Promise<void> {
    const listing = (await this.db.listings.where('inventoryItemId').equals(itemId).toArray()).find((l) => isLiveListing(l.status));
    if (!listing) throw new Error('No active listing');
    await this.db.listings.put({ ...listing, priceCents: cents });
    await this.db.events.put(
      this.event({ type: 'PRICE_CHANGED', at: now, inventoryItemId: itemId, listingId: listing.id, data: { from: listing.priceCents, to: cents }, provenance, isDemo: listing.isDemo }),
    );
  }

  /**
   * Record — or correct — the sale of an item. Works for items still in stock and for items Vinted already
   * shows as sold without a known price. One completed sale per item: a second call updates it.
   */
  async recordSale(itemId: string, salePriceCents: Cents, soldAt?: number, extraCostsCents: Cents | null = 0): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) throw new Error(`Unknown item ${itemId}`);
    const listings = (await this.db.listings.where('inventoryItemId').equals(itemId).toArray()).sort((a, b) => a.listedAt - b.listedAt);
    const active = listings.find((l) => isLiveListing(l.status)) ?? [...listings].reverse().find((l) => l.status === 'SOLD') ?? listings[listings.length - 1] ?? null;
    const existing = (await this.db.sales.where('inventoryItemId').equals(itemId).toArray()).find((s) => s.status !== 'REFUNDED');
    soldAt ??= existing?.soldAt ?? active?.soldAt ?? Date.now();
    if (existing) {
      await this.db.sales.put({ ...existing, salePriceCents, soldAt, extraCostsCents });
      await this.db.events.put(this.event({ type: 'ITEM_SOLD', at: soldAt, inventoryItemId: itemId, listingId: existing.listingId, data: { price: salePriceCents }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }));
      await this.db.events.where('inventoryItemId').equals(itemId).filter((e) => e.type === 'ITEM_SOLD' && e.data.price !== salePriceCents).delete();
      return;
    }
    const sale: Sale = {
      id: uid('sale'),
      inventoryItemId: itemId,
      listingId: active?.id ?? null,
      soldAt,
      salePriceCents,
      extraCostsCents,
      status: 'COMPLETED',
      isDemo: item.isDemo,
    };
    const preds = await this.db.predictions.where('inventoryItemId').equals(itemId).toArray();
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.sales, this.db.events, this.db.predictions], async () => {
      await this.db.sales.put(sale);
      await this.db.items.put({ ...item, status: 'SOLD', updatedAt: soldAt });
      if (active) await this.db.listings.put({ ...active, status: 'SOLD', soldAt });
      await this.db.events.put(this.event({ type: 'ITEM_SOLD', at: soldAt, inventoryItemId: itemId, listingId: active?.id ?? null, data: { price: salePriceCents }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }));
      for (const p of preds.filter((x) => !x.resolved)) {
        const resolved = resolvePrediction(p, sale);
        await this.db.predictions.put({ ...p, resolved });
        await this.db.events.put(
          this.event({ type: 'PREDICTION_RESOLVED', at: soldAt, inventoryItemId: itemId, listingId: null, data: { error: Math.round(resolved.priceError * 1000) / 1000 }, provenance: 'DERIVED', isDemo: item.isDemo }),
        );
      }
    });
    await this.track('first_sale_tracked');
  }

  /** Collect → analyze → store. Adapter failures propagate as MarketplaceError; local data is untouched. */
  async analyzeMarket(
    adapter: MarketplaceAdapter,
    subject: ComparableSubject,
    itemId: string | null,
    onStage?: (s: 'COLLECTING' | 'COMPARING' | 'READY') => void,
    now = Date.now(),
  ): Promise<ComparableAnalysis> {
    onStage?.('COLLECTING');
    const queries = buildQueries(subject);
    const results: SearchResult[] = [];
    for (const q of queries) results.push(await adapter.searchComparables(q));
    // Too little found: widen the search, at most twice (each is one call in the budget). A block stops everything.
    const collected = () => new Set(results.flatMap((r) => r.candidates.map((c) => c.id))).size;
    if (!adapter.isDemo && collected() < WIDEN_BELOW) {
      for (const q of widerQueries(subject, queries.map((x) => x.text)).slice(0, 2)) {
        try {
          results.push(await adapter.searchComparables(q));
          queries.push(q);
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (code === 'NETWORK_403' || code === 'RATE_LIMITED' || code === 'NOT_LOGGED_IN') throw e;
          break;
        }
        if (collected() >= WIDEN_BELOW) break;
      }
    }
    const queryStats = queries.map((q, i) => ({ text: q.text, returned: results[i]?.candidates.length ?? 0, total: results[i]?.totalEntries ?? null }));
    onStage?.('COMPARING');
    // Brand unknown: the results often say it (a brand sold on Vinted that the title names). Kept on the item.
    if (isUnknownBrand(subject.brand)) {
      const learned = brandFromResults(subject.title, results);
      if (learned) {
        subject = { ...subject, brand: learned };
        if (itemId) await this.setBrand(itemId, learned, 'INFERRED', now);
      }
    }
    const analysis = analyzeComparables(subject, results, { queries: queries.map((q) => q.text), source: adapter.isDemo ? 'DEMO' : 'VINTED', now, queryStats });
    const item = itemId ? await this.db.items.get(itemId) : null;
    const isDemo = adapter.isDemo || !!item?.isDemo;
    if (itemId) {
      await this.db.analyses.put({ id: `analysis_${itemId}`, inventoryItemId: itemId, at: now, analysis, isDemo });
      await this.db.events.put(
        this.event({
          type: 'MARKET_ANALYZED',
          at: now,
          inventoryItemId: itemId,
          listingId: null,
          data: { quality: analysis.quality, n: analysis.keptCount, median: analysis.distribution?.p50 ?? null },
          provenance: 'DERIVED',
          isDemo,
        }),
      );
    }
    await this.track('first_market_analysis');
    onStage?.('READY');
    return analysis;
  }

  /**
   * Link a Vinted purchase to a stock item. Cost = item price + buyer protection (0,70 € + 5 %, verified rule);
   * shipping stays UNKNOWN (never 0) until entered: the known total then explicitly excludes shipping.
   */
  async linkPurchase(purchaseId: string, itemId: string, now = Date.now()): Promise<void> {
    const p = await this.db.purchases.get(purchaseId);
    const item = await this.db.items.get(itemId);
    if (!p || !item) throw new Error('Unknown purchase or item');
    const protection = 70 + Math.round(p.priceCents * 0.05);
    const cost = p.priceCents + protection;
    await this.db.transaction('rw', [this.db.items, this.db.purchases, this.db.events], async () => {
      await this.db.purchases.put({ ...p, linkedItemId: itemId });
      await this.db.items.put({
        ...item,
        purchasePriceCents: cost,
        costDetail: { itemCents: p.priceCents, protectionCents: protection, shippingCents: null },
        purchaseDate: p.date ?? item.purchaseDate,
        purchaseSource: 'Vinted',
        updatedAt: now,
        meta: { ...item.meta, purchasePriceCents: { p: 'DERIVED', at: now } },
      });
      await this.db.events.put(
        this.event({ type: 'COST_ENTERED', at: now, inventoryItemId: itemId, listingId: null, data: { cost, source: 'vinted_purchase', shippingKnown: false }, provenance: 'DERIVED', isDemo: item.isDemo }),
      );
    });
    await this.track('first_cost_entered');
  }

  /**
   * A Vinted purchase entered by hand: item price + buyer protection (0,70 € + 5 %, DERIVED) + shipping.
   * Unknown shipping stays null — the total is then "known excluding shipping", never shipping = 0.
   */
  async setCostBreakdown(itemId: string, itemCents: Cents, shippingCents: Cents | null, now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) throw new Error(`Unknown item ${itemId}`);
    const protection = 70 + Math.round(itemCents * 0.05);
    const total = itemCents + protection + (shippingCents ?? 0);
    await this.db.transaction('rw', [this.db.items, this.db.events], async () => {
      await this.db.items.put({
        ...item,
        purchasePriceCents: total,
        costDetail: { itemCents, protectionCents: protection, shippingCents },
        purchaseSource: item.purchaseSource ?? 'Vinted',
        updatedAt: now,
        meta: { ...item.meta, purchasePriceCents: { p: 'USER_PROVIDED', at: now } },
      });
      await this.db.events.put(
        this.event({ type: 'COST_ENTERED', at: now, inventoryItemId: itemId, listingId: null, data: { cost: total, source: 'vinted_breakdown', shippingKnown: shippingCents !== null }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }),
      );
    });
    await this.track('first_cost_entered');
  }

  /** Shipping paid for a purchase: completes the total. null = still unknown. */
  async setShipping(itemId: string, shippingCents: Cents | null, now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item?.costDetail) throw new Error('No cost breakdown for this item');
    const d = { ...item.costDetail, shippingCents };
    const total = d.itemCents + (d.protectionCents ?? 0) + (shippingCents ?? 0);
    await this.db.items.put({ ...item, costDetail: d, purchasePriceCents: total, updatedAt: now });
  }

  async dismissPurchase(purchaseId: string): Promise<void> {
    const p = await this.db.purchases.get(purchaseId);
    if (p) await this.db.purchases.put({ ...p, dismissed: true });
  }

  /** Manual reservation (Vinted's API does not expose it reliably). Kept across re-imports. */
  async setReserved(itemId: string, reserved: boolean, now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) throw new Error(`Unknown item ${itemId}`);
    const to = reserved ? 'RESERVED' : 'LISTED';
    if (item.status === to) return;
    const listing = (await this.db.listings.where('inventoryItemId').equals(itemId).toArray()).find((l) => isLiveListing(l.status));
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.events], async () => {
      await this.db.items.put({ ...item, status: to, updatedAt: now, meta: { ...item.meta, status: { p: 'USER_PROVIDED', at: now } } });
      if (listing) await this.db.listings.put({ ...listing, status: listingStatusOf(to) });
      await this.db.events.put(
        this.event({ type: 'STATUS_CHANGED', at: now, inventoryItemId: itemId, listingId: listing?.id ?? null, data: { from: item.status, to }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }),
      );
    });
  }

  /* ── Atelier de mise en ligne ─────────────────────────── */

  /** Facts read on the item itself (labels): they replace whatever was inferred. */
  async updateItemFacts(
    itemId: string,
    patch: Partial<Pick<InventoryItem, 'brand' | 'model' | 'category' | 'size' | 'condition' | 'material'>>,
    now = Date.now(),
  ): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item) throw new Error(`Unknown item ${itemId}`);
    const meta = { ...item.meta };
    for (const k of Object.keys(patch)) meta[k] = { p: 'USER_PROVIDED', at: now };
    await this.db.items.put({ ...item, ...patch, meta, updatedAt: now });
  }

  async getPrep(itemId: string, now = Date.now()): Promise<Prep> {
    return (await this.db.preps.get(itemId)) ?? newPrep(itemId, now);
  }

  async savePrep(itemId: string, patch: Partial<Omit<Prep, 'itemId' | 'startedAt'>>, now = Date.now()): Promise<Prep> {
    const cur = await this.getPrep(itemId, now);
    const next = { ...cur, ...patch, itemId };
    await this.db.preps.put(next);
    return next;
  }

  /**
   * A lot bought at once, split into articles to list (status DRAFT → the workshop). Each gets its share of the
   * price paid (`costs`, from splitLot) — derived from the seller's total, so marked INFERRED, never OBSERVED.
   */
  async addLot(
    lines: readonly LotLine[],
    o: { costs: readonly (number | null)[]; purchaseDate: number | null; source: string | null; totalCents: number | null },
    now = Date.now(),
  ): Promise<string[]> {
    const ids: string[] = [];
    const where = [o.source?.trim() || null, o.totalCents !== null ? `lot de ${lines.length} · ${eurText(o.totalCents, 2)}` : `lot de ${lines.length}`].filter(Boolean).join(' · ');
    for (const [i, l] of lines.entries()) {
      const cost = o.costs[i] ?? null;
      const id = await this.addItem(
        { title: l.title, brand: l.brand, model: null, category: l.category, gender: null, size: l.size, condition: l.condition, purchasePriceCents: cost, purchaseDate: o.purchaseDate, purchaseSource: where, priceCents: null, listedAt: null, views: null, favorites: null, url: null, status: 'DRAFT' },
        now + i,
      );
      const it = await this.db.items.get(id);
      if (it) {
        await this.db.items.put({
          ...it,
          meta: { ...it.meta, ...(cost !== null ? { purchasePriceCents: { p: 'INFERRED' as const, at: now } } : {}), brand: { p: l.brandKnown ? ('INFERRED' as const) : ('UNKNOWN' as const), at: now }, category: { p: 'INFERRED' as const, at: now } },
        });
      }
      ids.push(id);
    }
    return ids;
  }

  /**
   * "Remettre en vente un similaire": `count` new articles to list, copied from one already sold or on sale —
   * brand, model, category, gender, era and parcel size. Size and condition are the seller's; measures, defects,
   * colours, material, references and photos are never copied (another physical article). Returns the new ids.
   */
  async relistSimilar(
    sourceId: string,
    o: { count: number; size: string | null; condition: Condition | null; costCents: Cents | null; purchaseDate: number | null },
    now = Date.now(),
  ): Promise<string[]> {
    const src = await this.db.items.get(sourceId);
    if (!src) throw new Error(`Unknown item ${sourceId}`);
    const vinted = (await this.db.listings.where('inventoryItemId').equals(sourceId).toArray()).filter((l) => /^\d+$/.test(l.platformListingId ?? '')).sort((a, b) => b.listedAt - a.listedAt)[0];
    const sale = (await this.db.sales.where('inventoryItemId').equals(sourceId).toArray()).find((x) => x.status !== 'REFUNDED') ?? null;
    const srcPrep = await this.db.preps.get(sourceId);
    const title = relistTitle(src.title, src.size, o.size);
    const template = { itemId: src.id, title: src.title, listingId: vinted?.platformListingId ?? null, size: src.size, soldCents: sale?.salePriceCents ?? null, soldAt: sale?.soldAt ?? null };
    const ids: string[] = [];
    for (let i = 0; i < Math.max(1, Math.min(20, Math.round(o.count))); i++) {
      const id = await this.addItem(
        { title, brand: src.brand, model: src.model, category: src.category, gender: src.gender, size: o.size, condition: o.condition, purchasePriceCents: o.costCents, purchaseDate: o.purchaseDate, purchaseSource: null, priceCents: null, listedAt: null, views: null, favorites: null, url: null, status: 'DRAFT' },
        now + i,
      );
      if (src.era) await this.db.items.update(id, { era: src.era });
      await this.savePrep(id, { packageSize: srcPrep?.packageSize ?? null, template }, now + i);
      ids.push(id);
    }
    return ids;
  }

  /** Time with the sheet open (measured). Idle stretches are capped by the caller. */
  async addPrepTime(itemId: string, seconds: number, now = Date.now()): Promise<void> {
    if (seconds <= 0) return;
    const cur = await this.getPrep(itemId, now);
    await this.db.preps.put({ ...cur, seconds: cur.seconds + seconds });
  }

  /**
   * The seller published it by hand on Vinted. ERA does not touch Vinted: the listing is linked
   * on the next import through the reference in the title.
   */
  async markPrepPublished(itemId: string, priceCents: Cents | null, now = Date.now()): Promise<void> {
    const cur = await this.getPrep(itemId, now);
    const item = await this.db.items.get(itemId);
    await this.db.preps.put({ ...cur, priceCents, readyAt: cur.readyAt ?? now, publishedAt: now });
    if (item)
      await this.db.events.put(
        this.event({ type: 'LISTING_PREPARED', at: now, inventoryItemId: itemId, listingId: null, data: { price: priceCents ?? 0, seconds: Math.round(cur.seconds) }, provenance: 'USER_PROVIDED', isDemo: item.isDemo }),
      );
  }

  /* ── Comptabilité ────────────────────────────────────── */

  /** Issue (or return) the invoice of a sale: next number of the sale's year, inside one transaction. */
  async issueInvoice(saleId: string, now = Date.now()): Promise<InvoiceRow> {
    return this.db.transaction('rw', [this.db.invoices, this.db.sales], async () => {
      const existing = await this.db.invoices.get(saleId);
      if (existing) return existing;
      const sale = await this.db.sales.get(saleId);
      if (!sale) throw new Error(`Unknown sale ${saleId}`);
      const year = new Date(sale.soldAt).getFullYear();
      const last = await this.db.invoices.where('year').equals(year).toArray();
      const seq = last.reduce((m, r) => Math.max(m, r.seq), 0) + 1;
      const row: InvoiceRow = { saleId, number: `${year}-${String(seq).padStart(4, '0')}`, year, seq, issuedAt: now, buyer: '' };
      await this.db.invoices.put(row);
      return row;
    });
  }

  async setInvoiceBuyer(saleId: string, buyer: string): Promise<void> {
    const row = await this.db.invoices.get(saleId);
    if (row) await this.db.invoices.put({ ...row, buyer });
  }

  /* ── Remboursements ──────────────────────────────────── */

  async setRefundReason(saleId: string, reason: RefundReason | null): Promise<void> {
    const sale = await this.db.sales.get(saleId);
    if (!sale) throw new Error(`Unknown sale ${saleId}`);
    await this.db.sales.put({ ...sale, refundReason: reason });
  }

  /** A sale that was refunded: kept for the refund analysis, excluded from revenue and profit. */
  async markRefunded(saleId: string, reason: RefundReason | null, now = Date.now()): Promise<void> {
    const sale = await this.db.sales.get(saleId);
    if (!sale) throw new Error(`Unknown sale ${saleId}`);
    await this.db.transaction('rw', [this.db.sales, this.db.events], async () => {
      await this.db.sales.put({ ...sale, status: 'REFUNDED', refundReason: reason });
      await this.db.events.put(this.event({ type: 'SALE_REFUNDED', at: now, inventoryItemId: sale.inventoryItemId, listingId: sale.listingId, data: { price: sale.salePriceCents }, provenance: 'USER_PROVIDED', isDemo: sale.isDemo }));
    });
  }

  async storePrediction(p: Omit<PricePrediction, 'id' | 'resolved'>): Promise<void> {
    const open = (await this.db.predictions.where('inventoryItemId').equals(p.inventoryItemId).toArray()).filter((x) => !x.resolved && x.at > p.at - DAY);
    // One open prediction per item per day: re-analysing doesn't inflate the learning set.
    await this.db.predictions.bulkDelete(open.map((x) => x.id));
    await this.db.predictions.put({ ...p, id: uid('pred'), resolved: null });
  }

  async recordDecision(key: string, itemId: string | null, action: string, outcome: 'ACCEPTED' | 'DISMISSED' | 'SNOOZED', now = Date.now()): Promise<void> {
    await this.db.decisions.put({ id: uid('dec'), recommendationKey: key, inventoryItemId: itemId, action, outcome, at: now, until: outcome === 'SNOOZED' ? now + 7 * DAY : null });
  }

  /**
   * Undo a repost recognised by title: the new announcement was another article after all. It becomes its
   * own article (descriptive fields copied, cost and purchase date unknown — never guessed); the old article
   * keeps its history and, its announcement being gone from Vinted, leaves the stock (INFERRED).
   * Returns the new article's id, or null when the event is not a recognised repost.
   */
  async splitRepost(eventId: string, now = Date.now()): Promise<string | null> {
    const ev = await this.db.events.get(eventId);
    if (!ev || ev.type !== 'LISTING_REPUBLISHED' || !ev.inventoryItemId || !ev.listingId) return null;
    const item = await this.db.items.get(ev.inventoryItemId);
    const listing = await this.db.listings.get(ev.listingId);
    if (!item || !listing) return null;
    const newId = uid('item');
    await this.db.transaction('rw', [this.db.items, this.db.listings, this.db.observations, this.db.events, this.db.sales], async () => {
      await this.db.items.put({
        ...item,
        id: newId,
        title: listing.title,
        purchasePriceCents: null,
        costDetail: null,
        purchaseDate: null,
        purchaseSource: null,
        createdAt: now,
        updatedAt: now,
        // Only what describes the listing carries over; cost-related provenance does not.
        meta: Object.fromEntries(['status', 'brand', 'category', 'size', 'condition'].flatMap((k) => (item.meta[k] ? [[k, item.meta[k]!]] : []))),
      });
      await this.db.listings.put({ ...listing, inventoryItemId: newId });
      await this.db.observations.where('inventoryItemId').equals(item.id).filter((o) => o.listingId === listing.id).modify({ inventoryItemId: newId });
      await this.db.sales.where('inventoryItemId').equals(item.id).filter((x) => x.listingId === listing.id).modify({ inventoryItemId: newId });
      // The price change recorded across the two announcements compared two different articles: dropped.
      await this.db.events
        .where('inventoryItemId')
        .equals(item.id)
        .filter((e) => e.listingId === listing.id && e.type === 'PRICE_CHANGED' && e.at === ev.at && e.data.from === ev.data.priceFrom)
        .delete();
      await this.db.events.where('inventoryItemId').equals(item.id).filter((e) => e.listingId === listing.id).modify({ inventoryItemId: newId });
      await this.db.events.put({ ...ev, type: 'LISTING_PUBLISHED', inventoryItemId: newId, data: { price: listing.priceCents }, provenance: 'USER_PROVIDED' });
      const stillLive = await this.db.listings.where('inventoryItemId').equals(item.id).filter((l) => isLiveListing(l.status)).count();
      if (!stillLive && item.status !== 'SOLD' && item.status !== 'ARCHIVED') {
        await this.db.items.put({ ...item, status: 'ARCHIVED', updatedAt: now, meta: { ...item.meta, status: { p: 'INFERRED', at: now } } });
        await this.db.events.put(this.event({ type: 'STATUS_CHANGED', at: now, inventoryItemId: item.id, listingId: null, data: { from: item.status, to: 'ARCHIVED' }, provenance: 'INFERRED' }));
      }
    });
    return newId;
  }

  /** Fill an unknown brand (never overwrite one the seller or Vinted gave). */
  async setBrand(itemId: string, brand: string, p: 'OBSERVED' | 'INFERRED', now = Date.now()): Promise<void> {
    const item = await this.db.items.get(itemId);
    if (!item || !isUnknownBrand(item.brand)) return;
    await this.db.items.put({ ...item, brand, updatedAt: now, meta: { ...item.meta, brand: { p, at: now } } });
  }

  async resetAll(): Promise<void> {
    await this.db.delete();
    await this.db.open();
  }
}

export const repo = new EraRepository();
