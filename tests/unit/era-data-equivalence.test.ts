import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type EraData, computeEraData } from '@/app/era-data';
import { generateDemoDataset, rng } from '@/data/fixtures/demo';
import type { DomainEvent, ListingObservation } from '@/domain/entities';
import { DAY } from '@/domain/time';
import type { CapitalSummary, CapitalTrap } from '@/intelligence/capital';
import { computeItemIntel } from '@/intelligence/decision';
import { favoriteGains } from '@/intelligence/favorites';
import { startPrices } from '@/intelligence/markdown';
import { observationsByListing } from '@/intelligence/observations';
import { type ItemView, buildItemViews } from '@/intelligence/portfolio';
import { nicheKey } from '@/intelligence/seller-model';
import { type LastDrop, type Sensitivity, buildSensitivityIndex, lastDrops } from '@/intelligence/sensitivity';
import { median, pushTo, sortedAsc } from '@/intelligence/stats';
import { bigInputs } from '../bench/fixture';

/*
 * The dashboard state must not change when its engines get faster. The snapshot below was recorded with the
 * engines as they were before the 10 000-article optimisation (traps looked up by scanning, observations
 * re-scanned per drop, quantiles re-sorting the same sales); every later version must give the same state, value
 * for value: unknown (null) never becomes 0, NaN never becomes null.
 */

const NOW = Date.UTC(2026, 8, 28, 12);

/** The whole state by value: Maps and Sets expanded, NaN / ±Infinity / −0 / undefined kept distinct from null and 0. */
function canonical(d: EraData): string {
  return JSON.stringify(d, function (key, v: unknown) {
    // Counted on the machine's local calendar: only their total is the same in every time zone.
    if ((key === 'seasonality' || key === 'weekdays') && Array.isArray(v)) return (v as number[]).reduce((a, b) => a + b, 0);
    if (v instanceof Map) return { $map: [...v] };
    if (v instanceof Set) return { $set: [...v] };
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return '$NaN';
      if (!Number.isFinite(v)) return v > 0 ? '$Inf' : '$-Inf';
      if (Object.is(v, -0)) return '$-0';
    }
    if (v === undefined) return '$undefined';
    return v;
  });
}

const digest = (d: EraData) => createHash('sha256').update(canonical(d)).digest('hex');

/** One readable line per sampled article, for a diff that says what moved. */
function sample(d: EraData): string[] {
  return d.intel
    .filter((_, k) => k % 6 === 0)
    .map((i) =>
      [
        i.view.item.id,
        `trap=${i.trap ? `${i.trap.severity.toFixed(3)}/${i.trap.reasons.join('+')}` : '-'}`,
        `sens=${i.sensitivity.basis}/${i.sensitivity.status}/${i.sensitivity.n}/${i.sensitivity.effect?.toFixed(4) ?? '-'}`,
        `drop=${i.lastDrop ? `${i.lastDrop.daysSince}d/${i.lastDrop.effect?.toFixed(4) ?? '-'}` : '-'}`,
        `repost=${i.lastRepost ? `${i.lastRepost.daysSince}d/${i.lastRepost.count}` : '-'}`,
        `stag=${i.stagnation?.state ?? '-'}`,
        `price=${i.pricing ? `${i.pricing.status}/${i.pricing.expectedSaleCents ?? '-'}` : '-'}`,
        `reco=${i.recommendation ? `${i.recommendation.action}/${i.recommendation.priority.toFixed(2)}/${i.recommendation.confidence}` : '-'}`,
      ].join(' '),
    );
}

describe('dashboard state is unchanged by the engine optimisations', () => {
  // generateDemoMarket stamps comparables with the wall clock: freeze it so the fixture is the same on every run.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('a 450-article account gives the recorded state, first computation and cached indexes alike', () => {
    const x = bigInputs(NOW, { stock: 200, sold: 250, readsPerListing: 40 });
    const first = computeEraData(x);
    // The fixture must keep exercising the paths the optimisations touched.
    const n = (f: (i: EraData['intel'][number]) => unknown) => first.intel.filter(f).length;
    expect(n((i) => i.trap)).toBeGreaterThan(10);
    expect(n((i) => i.lastDrop?.effect != null)).toBeGreaterThan(10);
    expect(n((i) => i.sensitivity.basis === 'DROPS')).toBeGreaterThan(10);
    expect(n((i) => i.sensitivity.basis === 'CROSS')).toBeGreaterThan(10);
    expect(n((i) => i.lastRepost)).toBeGreaterThan(5);
    expect(first.priorities.find((p) => p.code === 'NEW_FAVORITES')?.count).toBeGreaterThan(5);
    expect(first.priorities.find((p) => p.code === 'REFUND_REASON')?.count).toBeGreaterThan(2);

    const h = digest(first);
    // Same rows again: the per-array indexes are now cached, the answer must not move.
    expect(digest(computeEraData(x))).toBe(h);
    expect({ sha256: h, intel: first.intel.length, priorities: first.priorities.map((p) => `${p.code}:${p.count}`), sample: sample(first) }).toMatchSnapshot();
    // The trap index gives the very trap the scan found.
    for (const i of first.intel) expect(i.trap).toBe(first.capital.traps.find((t) => t.itemId === i.view.item.id) ?? null);
  });
});

/* ── The previous implementations, verbatim, as the reference for the rewritten ones ───────────────────────── */

function refViewsAt(obs: ListingObservation[], t: number): number | null {
  let best: ListingObservation | null = null;
  for (const o of obs) if (o.views !== null && Math.abs(o.at - t) <= 3 * DAY && (!best || Math.abs(o.at - t) < Math.abs(best.at - t))) best = o;
  return best?.views ?? null;
}

function refDropEffect(obs: ListingObservation[], at: number, window = 7 * DAY): number | null {
  const v0 = refViewsAt(obs, at - window);
  const v1 = refViewsAt(obs, at);
  const v2 = refViewsAt(obs, at + window);
  if (v0 === null || v1 === null || v2 === null) return null;
  const before = (v1 - v0) / 7;
  const after = (v2 - v1) / 7;
  if (before <= 0) return after > 0 ? 1 : null;
  return after / before - 1;
}

function refRank(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  idx.forEach(([, i], k) => (r[i] = k));
  return r;
}

function refSpearman(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3) return null;
  const ra = refRank(a);
  const rb = refRank(b);
  let d2 = 0;
  for (let i = 0; i < n; i++) d2 += (ra[i]! - rb[i]!) ** 2;
  return 1 - (6 * d2) / (n * (n * n - 1));
}

const REF_UNKNOWN: Sensitivity = { status: 'UNKNOWN', basis: 'NONE', n: 0, effect: null, scope: null };

function refSensitivityIndex(views: readonly ItemView[], observations: readonly ListingObservation[], priceEvents: readonly DomainEvent[]): Map<string, Sensitivity> {
  const obsByListing = observationsByListing(observations);
  const niche = new Map(views.map((v) => [v.item.id, nicheKey(v.item.brand, v.item.model, v.item.category)]));
  const drops = new Map<string, number[]>();
  for (const e of priceEvents) {
    if (e.type !== 'PRICE_CHANGED' || !e.listingId || !e.inventoryItemId) continue;
    const from = e.data.from;
    const to = e.data.to;
    if (typeof from !== 'number' || typeof to !== 'number' || to >= from) continue;
    const eff = refDropEffect(obsByListing.get(e.listingId) ?? [], e.at);
    if (eff === null) continue;
    const k = niche.get(e.inventoryItemId);
    if (k) pushTo(drops, k, eff);
  }
  const live = new Map<string, { price: number; vpd: number }[]>();
  for (const v of views) {
    const l = v.current;
    if (!v.inStock || !l || l.views === null || v.askPrice === null) continue;
    const days = Math.max(1, v.daysListed ?? 1);
    const k = niche.get(v.item.id)!;
    pushTo(live, k, { price: v.askPrice, vpd: l.views / days });
  }
  const byNiche = new Map<string, Sensitivity>();
  for (const k of new Set([...drops.keys(), ...live.keys()])) {
    const d = drops.get(k) ?? [];
    if (d.length >= 3) {
      const eff = median(d);
      byNiche.set(k, { status: eff >= 0.25 ? 'SENSITIVE' : eff <= 0.1 ? 'INSENSITIVE' : 'UNKNOWN', basis: 'DROPS', n: d.length, effect: eff, scope: k });
      continue;
    }
    const c = live.get(k) ?? [];
    if (c.length >= 6) {
      const rho = refSpearman(
        c.map((x) => x.price),
        c.map((x) => x.vpd),
      );
      if (rho !== null)
        byNiche.set(k, { status: rho <= -0.35 ? 'SENSITIVE' : Math.abs(rho) < 0.15 ? 'INSENSITIVE' : 'UNKNOWN', basis: 'CROSS', n: c.length, effect: rho, scope: k });
    }
  }
  const out = new Map<string, Sensitivity>();
  for (const v of views) out.set(v.item.id, byNiche.get(niche.get(v.item.id)!) ?? REF_UNKNOWN);
  return out;
}

function refLastDrops(priceEvents: readonly DomainEvent[], observations: readonly ListingObservation[], now: number): Map<string, LastDrop> {
  const obsByListing = observationsByListing(observations);
  const out = new Map<string, LastDrop>();
  for (const e of priceEvents) {
    if (e.type !== 'PRICE_CHANGED' || !e.inventoryItemId) continue;
    const from = e.data.from;
    const to = e.data.to;
    if (typeof from !== 'number' || typeof to !== 'number' || to >= from) continue;
    const prev = out.get(e.inventoryItemId);
    if (prev && prev.at >= e.at) continue;
    out.set(e.inventoryItemId, { at: e.at, from, to, daysSince: Math.floor((now - e.at) / DAY), effect: e.listingId ? refDropEffect(obsByListing.get(e.listingId) ?? [], e.at) : null });
  }
  return out;
}

function refFavoriteGains(views: readonly ItemView[], observations: readonly ListingObservation[], now: number, freshDays = 7) {
  const byListing = observationsByListing(observations);
  const out: { itemId: string; gained: number; now: number; since: number }[] = [];
  for (const v of views) {
    if (!v.inStock || !v.current) continue;
    const l = v.current;
    if (l.lastObservationAt != null && l.lastObservedAt !== null && l.lastObservedAt > l.lastObservationAt) continue;
    const obs = (byListing.get(v.current.id) ?? []).filter((o) => o.favorites !== null).sort((a, b) => a.at - b.at);
    if (obs.length < 2) continue;
    const last = obs[obs.length - 1]!;
    const prev = obs[obs.length - 2]!;
    if (now - last.at > freshDays * DAY) continue;
    const gained = last.favorites! - prev.favorites!;
    if (gained > 0) out.push({ itemId: v.item.id, gained, now: last.favorites!, since: prev.at });
  }
  return out.sort((a, b) => b.gained - a.gained);
}

function refStartPrices(observations: readonly ListingObservation[], priceEvents: readonly DomainEvent[]): Map<string, number> {
  const first = new Map<string, { at: number; cents: number }>();
  for (const o of observations) {
    const f = first.get(o.listingId);
    if (!f || o.at < f.at) first.set(o.listingId, { at: o.at, cents: o.priceCents });
  }
  const fromEvent = new Map<string, { at: number; cents: number }>();
  for (const e of priceEvents) {
    if (e.type !== 'PRICE_CHANGED' || !e.listingId || typeof e.data.from !== 'number' || first.has(e.listingId)) continue;
    const f = fromEvent.get(e.listingId);
    if (!f || e.at < f.at) fromEvent.set(e.listingId, { at: e.at, cents: e.data.from });
  }
  const out = new Map<string, number>();
  for (const [id, f] of first) out.set(id, f.cents);
  for (const [id, f] of fromEvent) out.set(id, f.cents);
  return out;
}

/**
 * Adversarial history on a demo account: reads on a half-day grid (so a drop is often exactly as far from the read
 * before as from the read after), several reads at the same instant, missing counts, rows and events out of order,
 * increases, events without a listing, one event at NaN.
 */
function messy(seed: number) {
  const r = rng(seed);
  const now = Date.UTC(2026, 8, 28, 12);
  const ds = generateDemoDataset(now, { soldCount: 40, stockCount: 70, seed });
  const views = buildItemViews(ds.items, ds.listings, ds.sales, now);
  const observations: ListingObservation[] = [];
  const events: DomainEvent[] = [];
  for (const l of ds.listings) {
    const reads = Math.floor(r() * 45);
    for (let k = 0; k < reads; k++) {
      const at = now - Math.floor(r() * 120) * (DAY / 2);
      const n = r() < 0.2 ? 2 : 1;
      for (let j = 0; j < n; j++)
        observations.push({ id: `o${observations.length}`, listingId: l.id, inventoryItemId: l.inventoryItemId, at, priceCents: 1000 + Math.floor(r() * 9000), views: r() < 0.25 ? null : Math.floor(r() * 300), favorites: r() < 0.25 ? null : Math.floor(r() * 12), provenance: 'OBSERVED' });
    }
    const drops = Math.floor(r() * 4);
    for (let k = 0; k < drops; k++) {
      const from = 1000 + Math.floor(r() * 9000);
      events.push({ id: `e${events.length}`, type: 'PRICE_CHANGED', at: now - Math.floor(r() * 100) * (DAY / 2), inventoryItemId: l.inventoryItemId, listingId: r() < 0.1 ? null : l.id, data: { from, to: r() < 0.15 ? from + 500 : from - 100 - Math.floor(r() * 800) }, provenance: 'OBSERVED', isDemo: true });
    }
  }
  events.push({ id: 'nan', type: 'PRICE_CHANGED', at: NaN, inventoryItemId: ds.listings[0]!.inventoryItemId, listingId: ds.listings[0]!.id, data: { from: 5000, to: 4000 }, provenance: 'OBSERVED', isDemo: true });
  // Rows and events in no particular order, as they come back from the database.
  const shuffle = <T>(xs: T[]) => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  };
  return { now, views, observations: shuffle(observations), events: shuffle(events) };
}

describe('rewritten engines answer exactly as their previous versions', () => {
  it('sensitivity, last drops, new favourites and start prices on adversarial histories', () => {
    let measured = 0;
    for (const seed of [1, 2, 3, 5, 8, 13, 21, 34]) {
      const m = messy(seed);
      // Start prices before any grouping exists (one pass) and after (read from the groups).
      const before = [...startPrices(m.observations, m.events)];
      const drops = lastDrops(m.events, m.observations, m.now);
      expect([...drops]).toStrictEqual([...refLastDrops(m.events, m.observations, m.now)]);
      expect([...buildSensitivityIndex(m.views, m.observations, m.events)]).toStrictEqual([...refSensitivityIndex(m.views, m.observations, m.events)]);
      expect(favoriteGains(m.views, m.observations, m.now)).toStrictEqual(refFavoriteGains(m.views, m.observations, m.now));
      expect(before).toStrictEqual([...refStartPrices(m.observations, m.events)]);
      expect([...startPrices(m.observations, m.events)]).toStrictEqual(before);
      measured += [...drops.values()].filter((d) => d.effect !== null).length;
    }
    // The histories did reach the measured branch, not only the "not covered" one.
    expect(measured).toBeGreaterThan(20);
  });

  it('the first trap listed for an article wins, as with find', () => {
    const now = Date.UTC(2026, 8, 28, 12);
    const ds = generateDemoDataset(now, { soldCount: 5, stockCount: 5, seed: 4 });
    const v = buildItemViews(ds.items, ds.listings, ds.sales, now).find((x) => x.inStock)!;
    const trap = (severity: number): CapitalTrap => ({ itemId: v.item.id, costCents: 3000, potentialProfitCents: null, daysHeld: 90, yield30: null, severity, reasons: ['LONG_HELD'] });
    const capital = { traps: [trap(1), trap(2)] } as unknown as CapitalSummary;
    expect(computeItemIntel(v, null, null, null, capital, now).trap!.severity).toBe(1);
    expect(computeItemIntel(v, null, null, null, { traps: [] } as unknown as CapitalSummary, now).trap).toBeNull();
    expect(computeItemIntel(v, null, null, null, null, now).trap).toBeNull();
  });

  it('sortedAsc gives the comparator sort, NaN, −0 and odd values included', () => {
    const r = rng(9);
    const cases: number[][] = [[], [3], [2, 1, 2, 1], [Infinity, -Infinity, 5, -5, 0, Infinity], [0, -0, 1, -0, 0], [NaN, 3, 1, NaN, 2], [1, undefined as unknown as number, 0]];
    for (let k = 0; k < 200; k++) cases.push(Array.from({ length: Math.floor(r() * 300) }, () => (r() < 0.5 ? Math.floor(r() * 50) : (r() - 0.5) * 1e6)));
    for (const xs of cases) {
      const copy = [...xs];
      expect(sortedAsc(xs)).toStrictEqual([...xs].sort((a, b) => a - b));
      expect(xs).toStrictEqual(copy);
    }
  });
});
