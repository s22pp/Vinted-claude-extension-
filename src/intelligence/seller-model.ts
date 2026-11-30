import type { Category, Confidence } from '@/domain/entities';
import type { Cents } from '@/domain/money';
import type { ItemView, SaleView } from './portfolio';
import { brandKey } from './normalize';
import { mean, median, quantileSorted, sortedAsc } from './stats';

/** Personal evidence for one segment (brand, category, niche or price band). Always carries its sample size. */
export interface SegmentStats {
  key: string;
  label: string;
  brand: string | null;
  category: Category | null;
  sold: number;
  refunded: number;
  inStock: number;
  avgBuyCents: Cents | null;
  avgSaleCents: Cents | null;
  /** Median REALISED sale price (cash actually received), the seller's real price. */
  medianSaleCents: Cents | null;
  /** The middle half of the realised prices (25th and 75th percentiles, to the euro): the seller's own price range. */
  lowSaleCents?: Cents | null;
  highSaleCents?: Cents | null;
  avgProfitCents: Cents | null;
  /** How many of the sold items had a known profit. */
  profitSample: number;
  medianDays: number | null;
  roi: number | null;
  /** Capital rotation: profit per € invested per 30 days of immobilisation (sold items with known cost). */
  yield30: number | null;
  sellThrough: number | null;
  /** Average (sale − last ask) / last ask. Negative = accepted discounts. */
  avgDiscount: number | null;
  confidence: Confidence;
}

export interface SellerModel {
  totalSold: number;
  /** Sales whose selling time is known (real publication and sale dates): the sample behind medianDays. */
  timedSold: number;
  medianDays: number | null;
  p90Days: number | null;
  refundRate: number | null;
  byBrand: SegmentStats[];
  byCategory: SegmentStats[];
  byNiche: SegmentStats[];
  byPriceBand: SegmentStats[];
  bySize: SegmentStats[];
  /** Sales count per calendar month (0 = January), for seasonality. */
  seasonality: number[];
  /** Sales count per weekday (0 = Monday). */
  weekdays: number[];
}

const euro = (c: number) => Math.round(c / 100) * 100;

export function sampleConfidence(n: number): Confidence {
  if (n >= 10) return 'HIGH';
  if (n >= 4) return 'MEDIUM';
  return 'LOW';
}

export function nicheKey(brand: string, model: string | null, category: Category): string {
  return `${brandKey(brand)}|${model ? model.toLowerCase() : category}`;
}

const PRICE_BANDS: [number, number, string][] = [
  [0, 2000, '< 20 €'],
  [2000, 4000, '20–40 €'],
  [4000, 7000, '40–70 €'],
  [7000, 12000, '70–120 €'],
  [12000, Infinity, '> 120 €'],
];

export function priceBandOf(cents: Cents): string {
  return PRICE_BANDS.find(([lo, hi]) => cents >= lo && cents < hi)?.[2] ?? '?';
}

function segment(
  key: string,
  label: string,
  brand: string | null,
  category: Category | null,
  sales: SaleView[],
  stock: ItemView[],
): SegmentStats {
  const done = sales.filter((s) => s.sale.status !== 'REFUNDED');
  const withProfit = done.filter((s) => s.profit !== null && s.cost !== null);
  const costs = done.map((s) => s.cost).filter((c): c is number => c !== null);
  const days = done.map((s) => s.daysToSale).filter((d): d is number => d !== null);
  const discounts = done
    .filter((s) => s.lastAskCents !== null && s.lastAskCents > 0)
    .map((s) => (s.sale.salePriceCents - s.lastAskCents!) / s.lastAskCents!);
  const profitSum = withProfit.reduce((a, s) => a + s.profit!, 0);
  const costSum = withProfit.reduce((a, s) => a + s.cost!, 0);
  const timed = withProfit.filter((s) => s.daysToSale !== null && s.cost! > 0);
  const capitalMonths = timed.reduce((a, s) => a + (s.cost! * Math.max(1, s.daysToSale!)) / 30, 0);
  const prices = done.map((s) => s.sale.salePriceCents);
  // Sorted once for the three quantiles (median, P25, P75) instead of once per quantile.
  const sortedPrices = sortedAsc(prices);
  return {
    key,
    label,
    brand,
    category,
    sold: done.length,
    refunded: sales.length - done.length,
    inStock: stock.length,
    avgBuyCents: costs.length ? euro(mean(costs)) : null,
    avgSaleCents: done.length ? euro(mean(prices)) : null,
    medianSaleCents: done.length ? euro(quantileSorted(sortedPrices, 0.5)) : null,
    lowSaleCents: done.length ? euro(quantileSorted(sortedPrices, 0.25)) : null,
    highSaleCents: done.length ? euro(quantileSorted(sortedPrices, 0.75)) : null,
    avgProfitCents: withProfit.length ? euro(profitSum / withProfit.length) : null,
    profitSample: withProfit.length,
    medianDays: days.length ? median(days) : null,
    roi: costSum > 0 ? profitSum / costSum : null,
    yield30: capitalMonths > 0 ? timed.reduce((a, s) => a + s.profit!, 0) / capitalMonths : null,
    sellThrough: done.length + stock.length > 0 ? done.length / (done.length + stock.length) : null,
    avgDiscount: discounts.length ? mean(discounts) : null,
    confidence: sampleConfidence(done.length),
  };
}

function groupBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const arr = m.get(k) ?? [];
    arr.push(x);
    m.set(k, arr);
  }
  return m;
}

export function buildSellerModel(
  views: readonly ItemView[],
  sv: readonly SaleView[],
  labels: { category: (c: Category) => string },
): SellerModel {
  const stock = views.filter((v) => v.inStock);
  const done = sv.filter((s) => s.sale.status !== 'REFUNDED');
  const days = done.map((s) => s.daysToSale).filter((d): d is number => d !== null);
  const display = new Map<string, string>();
  for (const v of views) display.set(brandKey(v.item.brand), v.item.brand);

  const build = (
    keyOfItem: (i: ItemView['item']) => string,
    labelOf: (k: string, sample: ItemView['item']) => string,
    dims: (sample: ItemView['item']) => { brand: string | null; category: Category | null },
  ): SegmentStats[] => {
    const sGroups = groupBy(sv, (s) => keyOfItem(s.item));
    const stGroups = groupBy(stock, (v) => keyOfItem(v.item));
    const keys = new Set([...sGroups.keys(), ...stGroups.keys()]);
    const out: SegmentStats[] = [];
    for (const k of keys) {
      const sample = sGroups.get(k)?.[0]?.item ?? stGroups.get(k)![0]!.item;
      const d = dims(sample);
      out.push(segment(k, labelOf(k, sample), d.brand, d.category, sGroups.get(k) ?? [], stGroups.get(k) ?? []));
    }
    return out.sort((a, b) => b.sold - a.sold || b.inStock - a.inStock);
  };

  const seasonality = Array.from({ length: 12 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  // One Date per sale for both counts (it was built twice).
  for (const s of done) {
    const d = new Date(s.sale.soldAt);
    seasonality[d.getMonth()]!++;
    weekdays[(d.getDay() + 6) % 7]!++;
  }
  // Sorted once for the median and the P90.
  const sortedDays = sortedAsc(days);

  const bandSales = groupBy(done, (s) => priceBandOf(s.sale.salePriceCents));
  const bandStock = groupBy(
    stock.filter((v) => v.askPrice !== null),
    (v) => priceBandOf(v.askPrice!),
  );

  return {
    totalSold: done.length,
    timedSold: days.length,
    medianDays: days.length ? quantileSorted(sortedDays, 0.5) : null,
    p90Days: days.length >= 5 ? quantileSorted(sortedDays, 0.9) : null,
    refundRate: sv.length ? (sv.length - done.length) / sv.length : null,
    byBrand: build(
      (i) => brandKey(i.brand),
      (k) => display.get(k) ?? k,
      (i) => ({ brand: brandKey(i.brand), category: null }),
    ),
    byCategory: build(
      (i) => i.category,
      (_k, i) => labels.category(i.category),
      (i) => ({ brand: null, category: i.category }),
    ),
    byNiche: build(
      (i) => nicheKey(i.brand, i.model, i.category),
      (_k, i) => `${i.brand} ${i.model ?? labels.category(i.category)}`,
      (i) => ({ brand: brandKey(i.brand), category: i.category }),
    ),
    byPriceBand: PRICE_BANDS.map(([, , label]) =>
      segment(label, label, null, null, bandSales.get(label) ?? [], bandStock.get(label) ?? []),
    ),
    bySize: build(
      (i) => sizeKey(i.size),
      (k) => k,
      () => ({ brand: null, category: null }),
    ).filter((s) => s.key !== '?'),
    seasonality,
    weekdays,
  };
}

export function sizeKey(size: string | null): string {
  const s = (size ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  return s || '?';
}

/** Best personal evidence for a subject: niche first, then brand, then category. */
export function personalEvidence(
  model: SellerModel,
  subject: { brand: string; model: string | null; category: Category },
): SegmentStats | null {
  const niche = model.byNiche.find((s) => s.key === nicheKey(subject.brand, subject.model, subject.category));
  if (niche && niche.sold >= 3) return niche;
  const brand = model.byBrand.find((s) => s.key === brandKey(subject.brand));
  if (brand && brand.sold >= 3) return brand;
  const cat = model.byCategory.find((s) => s.key === subject.category);
  if (cat && cat.sold >= 3) return cat;
  return null;
}

/** Niches worth a look: enough sample, ranked by profit velocity (profit per day to sell). */
export function rankNiches(model: SellerModel, minSample = 3): SegmentStats[] {
  return model.byNiche
    .filter((s) => s.sold >= minSample && s.avgProfitCents !== null)
    .sort((a, b) => velocityScore(b) - velocityScore(a));
}

export function velocityScore(s: SegmentStats): number {
  const days = Math.max(1, s.medianDays ?? 30);
  return (s.avgProfitCents ?? 0) / days;
}

/**
 * Your REALISED sale prices for the closest segment with ≥ 3 sales (niche → brand → category).
 * Never mixed with market asking prices; returned separately for a side-by-side view.
 */
export function realizedFor(
  sales: readonly SaleView[],
  subject: { brand: string; model: string | null; category: Category },
  excludeItemId: string | null = null,
): { scope: 'niche' | 'brand' | 'category'; points: { v: Cents; label: string }[] } | null {
  const done = sales.filter((s) => s.sale.status !== 'REFUNDED' && s.item.id !== excludeItemId);
  const levels: ['niche' | 'brand' | 'category', (s: SaleView) => boolean][] = [
    ['niche', (s) => nicheKey(s.item.brand, s.item.model, s.item.category) === nicheKey(subject.brand, subject.model, subject.category)],
    ['brand', (s) => brandKey(s.item.brand) === brandKey(subject.brand)],
    ['category', (s) => s.item.category === subject.category],
  ];
  for (const [scope, f] of levels) {
    const xs = done.filter(f);
    if (xs.length >= 3) return { scope, points: xs.map((s) => ({ v: s.sale.salePriceCents, label: s.item.title })) };
  }
  return null;
}
