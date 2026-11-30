import type { Recommendation, ActionCode, ItemIntel } from './decision';
import type { CapitalSummary } from './capital';
import type { SaleView } from './portfolio';
import { DAY } from '@/domain/time';

/**
 * ERA Flux — management by exception (ADR-009). Every source of « something to do » (parcels to ship, sales with no
 * price, the advice on each article) becomes ONE queue, ranked the same way for all: how soon it matters, then how
 * much money is at stake. Pure: the screen only draws it.
 *
 * Money at stake is never a promised gain. It is the money the decision moves, labelled by what it is:
 *   CASH    a sale waiting on the seller (a parcel to ship): its price, released once delivered;
 *   CAPITAL the known cost of an article in stock (what is tied up and would come back);
 *   PRICE   the asking price when the cost is unknown (ERA cannot say the capital);
 *   GAIN    the difference a price rise would add if the article sells.
 */

export type FlowAction = ActionCode | 'SHIP' | 'MISSING_SALE';
export type StakeBasis = 'CASH' | 'CAPITAL' | 'PRICE' | 'GAIN';
/** NOW: a buyer waits (a parcel). TODAY: money is losing value (risk advice). WEEK: the rest. */
export type Urgency = 'NOW' | 'TODAY' | 'WEEK';

export interface FlowEntry {
  key: string;
  action: FlowAction;
  itemId: string | null;
  saleId: string | null;
  title: string;
  stake: { cents: number | null; basis: StakeBasis };
  urgency: Urgency;
  reco: Recommendation | null;
  /** Days the article has been held (its capital's age), when known. */
  daysHeld: number | null;
}

const URGENCY_RANK: Record<Urgency, number> = { NOW: 0, TODAY: 1, WEEK: 2 };

/** HOLD is not an exception: nothing to do. */
const SKIP: readonly ActionCode[] = ['HOLD'];

function stakeOf(intel: ItemIntel, r: Recommendation): FlowEntry['stake'] {
  const cost = intel.view.cost;
  const ask = intel.view.askPrice;
  if (r.action === 'RAISE_PRICE' && typeof r.actionParams.price === 'number' && ask !== null) return { cents: Math.max(0, r.actionParams.price - ask), basis: 'GAIN' };
  if (cost !== null && r.action !== 'ADD_COST') return { cents: cost, basis: 'CAPITAL' };
  return { cents: ask, basis: 'PRICE' };
}

function urgencyOf(r: Recommendation): Urgency {
  return r.tone === 'risk' ? 'TODAY' : 'WEEK';
}

export function buildFlow(intel: readonly ItemIntel[], sales: readonly SaleView[]): FlowEntry[] {
  const out: FlowEntry[] = [];
  for (const s of sales) {
    if (!s.sale.needsAction || s.sale.status === 'REFUNDED') continue;
    out.push({
      key: `ship:${s.sale.id}`,
      action: 'SHIP',
      itemId: s.item.id,
      saleId: s.sale.id,
      title: s.item.title,
      stake: { cents: s.sale.salePriceCents, basis: 'CASH' },
      urgency: 'NOW',
      reco: null,
      daysHeld: null,
    });
  }
  for (const i of intel) {
    const r = i.recommendation;
    if (!r || SKIP.includes(r.action)) continue;
    out.push({
      key: r.key,
      action: r.action,
      itemId: i.view.item.id,
      saleId: null,
      title: i.view.item.title,
      stake: stakeOf(i, r),
      urgency: urgencyOf(r),
      reco: r,
      daysHeld: i.view.daysHeld,
    });
  }
  return out.sort(
    (a, b) =>
      URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] ||
      (b.stake.cents ?? -1) - (a.stake.cents ?? -1) ||
      (b.reco?.priority ?? 0) - (a.reco?.priority ?? 0) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/** The state of the business in a few facts, each one a filter of the queue. */
export interface Brief {
  profit30: number;
  /** Sales of the last 30 days whose cost is unknown: their profit is not in profit30 (never counted as 0). */
  unknownProfit30: number;
  sales30: number;
  revenue30: number;
  invested: number | null;
  investedUnknown: number;
  dormant: number | null;
  toShip: number;
  toShipCents: number;
  decisions: number;
  stakeCents: number;
}

export function briefOf(flow: readonly FlowEntry[], sales: readonly SaleView[], capital: CapitalSummary, now: number): Brief {
  const recent = sales.filter((s) => s.sale.status === 'COMPLETED' && s.sale.soldAt >= now - 30 * DAY);
  const known = recent.filter((s) => s.profit !== null);
  const ship = flow.filter((f) => f.action === 'SHIP');
  const metric = (m: CapitalSummary['invested']) => (m.status === 'unknown' ? null : m.value);
  return {
    profit30: known.reduce((a, s) => a + (s.profit ?? 0), 0),
    unknownProfit30: recent.length - known.length,
    sales30: recent.length,
    revenue30: recent.reduce((a, s) => a + s.sale.salePriceCents, 0),
    invested: metric(capital.invested),
    investedUnknown: capital.invested.status === 'known' ? 0 : capital.invested.missing,
    dormant: metric(capital.over60),
    toShip: ship.length,
    toShipCents: ship.reduce((a, f) => a + (f.stake.cents ?? 0), 0),
    decisions: flow.length - ship.length,
    stakeCents: flow.reduce((a, f) => a + (f.action === 'SHIP' ? 0 : (f.stake.cents ?? 0)), 0),
  };
}

/** The money map: where the capital sits by age, then what came back in 30 days. Each band filters the queue. */
export interface MoneyBand {
  key: '0-30' | '30-60' | '60-90' | '90+';
  cents: number;
  count: number;
}

export function moneyBands(capital: CapitalSummary): MoneyBand[] {
  return capital.aging.map((a) => ({ key: a.bucket, cents: a.invested.status === 'unknown' ? 0 : a.invested.value, count: a.count }));
}

// ————————————————————————————————————————— Intent —————————————————————————————————————————

export type FlowFilter = 'SHIP' | 'PRICE' | 'COST' | 'DORMANT' | 'REPOST' | 'ANALYZE';
export type Intent = { kind: 'FREE_CASH'; cents: number } | { kind: 'FILTER'; filter: FlowFilter } | { kind: 'GOAL'; cents: number } | { kind: 'SEARCH'; text: string } | { kind: 'NONE' };

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** « 300 », « 1 500 € », « 2k » → cents; null when there is no amount. */
export function amountIn(text: string): number | null {
  const m = fold(text).match(/(\d[\d\s.]*(?:,\d+)?)\s*(k)?\s*(?:€|eur|euros?)?/);
  if (!m) return null;
  const n = Number(m[1]!.replace(/[\s.]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * (m[2] ? 1000 : 1) * 100);
}

/**
 * What the seller asked, in their words (French), read locally — no model, no network. Unknown words fall back to a
 * search of the queue by title or brand.
 */
export function parseIntent(raw: string): Intent {
  const q = fold(raw.trim());
  if (!q) return { kind: 'NONE' };
  const amount = amountIn(q);
  if (/liber|degag|cash|tresor|besoin de/.test(q) && amount) return { kind: 'FREE_CASH', cents: amount };
  if (/objectif|gagner|atteindre|par mois|\/ ?mois|mensuel/.test(q) && amount) return { kind: 'GOAL', cents: amount };
  if (/colis|envo|expedi|bordereau/.test(q)) return { kind: 'FILTER', filter: 'SHIP' };
  if (/dor|stagn|immobil|vieux|ancien|bloque/.test(q)) return { kind: 'FILTER', filter: 'DORMANT' };
  if (/cout|achat manquant|prix d.?achat/.test(q)) return { kind: 'FILTER', filter: 'COST' };
  if (/republi|repost/.test(q)) return { kind: 'FILTER', filter: 'REPOST' };
  if (/analys|compar|marche/.test(q)) return { kind: 'FILTER', filter: 'ANALYZE' };
  if (/prix|baiss|augment|monte|solde/.test(q)) return { kind: 'FILTER', filter: 'PRICE' };
  return { kind: 'SEARCH', text: raw.trim() };
}

export function matchesFilter(f: FlowEntry, filter: FlowFilter, dormantDays = 60): boolean {
  switch (filter) {
    case 'SHIP':
      return f.action === 'SHIP';
    case 'PRICE':
      return f.action === 'SET_PRICE' || f.action === 'SMALL_DROP' || f.action === 'RAISE_PRICE' || f.action === 'FREE_CAPITAL';
    case 'COST':
      return f.action === 'ADD_COST';
    case 'DORMANT':
      return f.action !== 'SHIP' && (f.daysHeld ?? 0) >= dormantDays;
    case 'REPOST':
      return f.action === 'REPOST';
    case 'ANALYZE':
      return f.action === 'ANALYZE' || f.action === 'REVIEW_LISTING';
  }
}

// ————————————————————————————————————— Free cash: a plan —————————————————————————————————————

export interface CashLine {
  itemId: string;
  title: string;
  /** The fast price: ERA's FAST strategy from the comparables when it has one, else 85 % of the asking price. */
  priceCents: number;
  priceBasis: 'COMPARABLES' | 'ASK_85';
  costCents: number | null;
  /** Margin given up versus the asking price. */
  givenUpCents: number;
  daysHeld: number | null;
  fastDays: { min: number; max: number } | null;
}

export interface CashPlan {
  targetCents: number;
  lines: CashLine[];
  cashCents: number;
  givenUpCents: number;
  /** Known-cost lines' profit at the fast price (unknown-cost lines are not in it). */
  profitCents: number;
  reached: boolean;
}

/**
 * Which articles to sell fast to free `targetCents`, giving up as little margin as possible per euro freed, oldest
 * capital first on ties — never below a known cost. An estimate: the fast price is a price to set, not a sale.
 */
export function freeCashPlan(intel: readonly ItemIntel[], targetCents: number): CashPlan {
  const candidates: CashLine[] = [];
  for (const i of intel) {
    const v = i.view;
    if (!v.inStock || v.item.status !== 'LISTED' || v.askPrice === null) continue;
    const ask = v.askPrice;
    const cost = v.cost;
    const fast = i.pricing?.status === 'OK' ? i.pricing.options.find((o) => o.strategy === 'FAST') : undefined;
    let price = fast ? Math.min(ask, fast.range.max) : Math.round(ask * 0.85);
    const basis: CashLine['priceBasis'] = fast ? 'COMPARABLES' : 'ASK_85';
    if (cost !== null) price = Math.max(price, cost);
    if (price <= 0) continue;
    candidates.push({ itemId: v.item.id, title: v.item.title, priceCents: price, priceBasis: basis, costCents: cost, givenUpCents: Math.max(0, ask - price), daysHeld: v.daysHeld, fastDays: fast ? fast.days : null });
  }
  candidates.sort((a, b) => a.givenUpCents / a.priceCents - b.givenUpCents / b.priceCents || (b.daysHeld ?? 0) - (a.daysHeld ?? 0) || (a.itemId < b.itemId ? -1 : 1));
  const lines: CashLine[] = [];
  let cash = 0;
  for (const c of candidates) {
    if (cash >= targetCents) break;
    lines.push(c);
    cash += c.priceCents;
  }
  return {
    targetCents,
    lines,
    cashCents: cash,
    givenUpCents: lines.reduce((a, l) => a + l.givenUpCents, 0),
    profitCents: lines.reduce((a, l) => a + (l.costCents === null ? 0 : l.priceCents - l.costCents), 0),
    reached: cash >= targetCents,
  };
}

// ————————————————————————————————— Consequences of a price —————————————————————————————————

export interface PriceConsequence {
  priceCents: number;
  marginCents: number | null;
  roi: number | null;
  /** Share of the kept comparables asking less than this price (0–1): lower sells sooner, per the market. */
  cheaperThan: number | null;
  /** The strategy whose range holds this price, with its expected days — a range from the comparables, never a date. */
  days: { min: number; max: number } | null;
  comparables: number;
}

export function priceConsequence(intel: ItemIntel, priceCents: number): PriceConsequence {
  const cost = intel.view.cost;
  const kept = intel.analysis?.comparables.filter((c) => c.kept).map((c) => c.candidate.priceCents) ?? [];
  const below = kept.filter((p) => p < priceCents).length;
  const opt = intel.pricing?.status === 'OK' ? intel.pricing.options.find((o) => priceCents >= o.range.min && priceCents <= o.range.max) ?? null : null;
  return {
    priceCents,
    marginCents: cost === null ? null : priceCents - cost,
    roi: cost === null || cost === 0 ? null : (priceCents - cost) / cost,
    cheaperThan: kept.length ? 1 - below / kept.length : null,
    days: opt ? opt.days : null,
    comparables: kept.length,
  };
}
