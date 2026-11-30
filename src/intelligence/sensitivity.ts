import type { DomainEvent, ListingObservation } from '@/domain/entities';
import { DAY } from '@/domain/time';
import { observationsByListing } from './observations';
import { nicheKey } from './seller-model';
import type { ItemView } from './portfolio';
import { median, pushTo } from './stats';

/**
 * Does price actually move views for this kind of article — for THIS seller?
 * Two measured sources, never an assumption:
 *  1. DROPS  — the seller's own past price drops: views per day in the week before vs the week after.
 *  2. CROSS  — among live listings of the same niche: do cheaper ones get more views per day? (rank correlation)
 * Niche articles often don't react to price: then ERA must not recommend lowering it.
 */
export type SensitivityStatus = 'SENSITIVE' | 'INSENSITIVE' | 'UNKNOWN';

export interface Sensitivity {
  status: SensitivityStatus;
  basis: 'DROPS' | 'CROSS' | 'NONE';
  n: number;
  /** DROPS: median relative change in views/day after a drop. CROSS: Spearman rho(price, views/day). */
  effect: number | null;
  scope: string | null;
}

const UNKNOWN: Sensitivity = { status: 'UNKNOWN', basis: 'NONE', n: 0, effect: null, scope: null };

const NEAR = 3 * DAY;

function viewsAt(obs: readonly ListingObservation[], t: number): number | null {
  // nearest observation within 3 days
  let best: ListingObservation | null = null;
  for (const o of obs) if (o.views !== null && Math.abs(o.at - t) <= NEAR && (!best || Math.abs(o.at - t) < Math.abs(best.at - t))) best = o;
  return best?.views ?? null;
}

/**
 * viewsAt on observations sorted by time (observationsByListing), by binary search instead of a scan of the whole
 * history: the same pick — the closest observation with a views count within 3 days; at equal distance the one the
 * scan meets first (the earlier time, then the first row of that time).
 */
function viewsAtSorted(obs: readonly ListingObservation[], t: number): number | null {
  let lo = 0;
  let hi = obs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (obs[mid]!.at < t) lo = mid + 1;
    else hi = mid;
  }
  // From lo on, at ≥ t: the first row with a views count is the closest after t.
  let after: ListingObservation | null = null;
  for (let i = lo; i < obs.length; i++) {
    const o = obs[i]!;
    const dist = Math.abs(o.at - t);
    if (dist > NEAR) break;
    if (o.views !== null && dist <= NEAR) {
      after = o;
      break;
    }
  }
  // Before lo, at < t: the latest time with a views count, and the first row of that time.
  let before: ListingObservation | null = null;
  for (let i = lo - 1; i >= 0; i--) {
    const o = obs[i]!;
    const dist = Math.abs(o.at - t);
    if (before ? o.at !== before.at : dist > NEAR) break;
    if (o.views !== null && dist <= NEAR) before = o;
  }
  const best = before && (!after || Math.abs(before.at - t) <= Math.abs(after.at - t)) ? before : after;
  return best?.views ?? null;
}

function effectOf(v0: number | null, v1: number | null, v2: number | null): number | null {
  if (v0 === null || v1 === null || v2 === null) return null;
  const before = (v1 - v0) / 7;
  const after = (v2 - v1) / 7;
  if (before <= 0) return after > 0 ? 1 : null;
  return after / before - 1;
}

/** Relative change in views/day around one price drop, or null when the observations don't cover it. */
export function dropEffect(obs: ListingObservation[], at: number, window = 7 * DAY): number | null {
  return effectOf(viewsAt(obs, at - window), viewsAt(obs, at), viewsAt(obs, at + window));
}

/** dropEffect on one listing's observations as observationsByListing gives them (sorted by time). */
function sortedDropEffect(obs: readonly ListingObservation[] | undefined, at: number, window = 7 * DAY): number | null {
  if (!obs) return null;
  return effectOf(viewsAtSorted(obs, at - window), viewsAtSorted(obs, at), viewsAtSorted(obs, at + window));
}

function rank(xs: number[]): number[] {
  // Positions sorted by value (stable: equal values keep their order), without a [value, position] pair per value.
  const order = Array.from(xs, (_, i) => i).sort((a, b) => xs[a]! - xs[b]!);
  const r = new Array<number>(xs.length);
  for (let k = 0; k < order.length; k++) r[order[k]!] = k;
  return r;
}

export function spearman(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3) return null;
  const ra = rank(a);
  const rb = rank(b);
  let d2 = 0;
  for (let i = 0; i < n; i++) d2 += (ra[i]! - rb[i]!) ** 2;
  return 1 - (6 * d2) / (n * (n * n - 1));
}

export function buildSensitivityIndex(
  views: readonly ItemView[],
  observations: readonly ListingObservation[],
  priceEvents: readonly DomainEvent[],
): Map<string, Sensitivity> {
  const obsByListing = observationsByListing(observations);
  const niche = new Map<string, string>();
  for (const v of views) niche.set(v.item.id, nicheKey(v.item.brand, v.item.model, v.item.category));

  // 1. Past drops, grouped by niche.
  const drops = new Map<string, number[]>();
  for (const e of priceEvents) {
    if (e.type !== 'PRICE_CHANGED' || !e.listingId || !e.inventoryItemId) continue;
    const from = e.data.from;
    const to = e.data.to;
    if (typeof from !== 'number' || typeof to !== 'number' || to >= from) continue;
    const k = niche.get(e.inventoryItemId);
    if (!k) continue;
    const eff = sortedDropEffect(obsByListing.get(e.listingId), e.at);
    if (eff !== null) pushTo(drops, k, eff);
  }

  // 2. Cross-section of live listings per niche.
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
      const rho = spearman(
        c.map((x) => x.price),
        c.map((x) => x.vpd),
      );
      if (rho !== null)
        byNiche.set(k, { status: rho <= -0.35 ? 'SENSITIVE' : Math.abs(rho) < 0.15 ? 'INSENSITIVE' : 'UNKNOWN', basis: 'CROSS', n: c.length, effect: rho, scope: k });
    }
  }

  const out = new Map<string, Sensitivity>();
  for (const v of views) out.set(v.item.id, byNiche.get(niche.get(v.item.id)!) ?? UNKNOWN);
  return out;
}

/** The latest price decrease of an item, and — once a week of observations covers it — its measured effect. */
export interface LastDrop {
  at: number;
  from: number;
  to: number;
  daysSince: number;
  /** Relative change in views/day in the week after vs the week before; null until measurable. */
  effect: number | null;
}

export function lastDrops(priceEvents: readonly DomainEvent[], observations: readonly ListingObservation[], now: number): Map<string, LastDrop> {
  // The latest decrease of each item first (the first one listed on equal times); its effect is then measured once,
  // not once for every older decrease it replaces.
  const latest = new Map<string, { e: DomainEvent; from: number; to: number }>();
  for (const e of priceEvents) {
    if (e.type !== 'PRICE_CHANGED' || !e.inventoryItemId) continue;
    const from = e.data.from;
    const to = e.data.to;
    if (typeof from !== 'number' || typeof to !== 'number' || to >= from) continue;
    const prev = latest.get(e.inventoryItemId);
    if (prev && prev.e.at >= e.at) continue;
    latest.set(e.inventoryItemId, { e, from, to });
  }
  const obsByListing = observationsByListing(observations);
  const out = new Map<string, LastDrop>();
  for (const [itemId, { e, from, to }] of latest) {
    out.set(itemId, {
      at: e.at,
      from,
      to,
      daysSince: Math.floor((now - e.at) / DAY),
      effect: e.listingId ? sortedDropEffect(obsByListing.get(e.listingId), e.at) : null,
    });
  }
  return out;
}
