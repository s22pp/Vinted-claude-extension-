import type { ListingObservation } from '@/domain/entities';
import { DAY } from '@/domain/time';
import { observationsByListing } from './observations';
import type { ItemView } from './portfolio';

export interface FavoriteGain {
  itemId: string;
  gained: number;
  now: number;
  since: number;
}

/**
 * Favourites gained between the two latest imports, per item still for sale — read from ERA's own
 * observation history (no extra Vinted call). Only recent imports count: an old gain is no longer news.
 */
export function favoriteGains(views: readonly ItemView[], observations: readonly ListingObservation[], now: number, freshDays = 7): FavoriteGain[] {
  const byListing = observationsByListing(observations);
  const out: FavoriteGain[] = [];
  for (const v of views) {
    if (!v.inStock || !v.current) continue;
    // The latest import found nothing new (no observation stored since): no favourite gained since then.
    const l = v.current;
    if (l.lastObservationAt != null && l.lastObservedAt !== null && l.lastObservedAt > l.lastObservationAt) continue;
    // The listing's rows are already sorted by time (stable): the two latest with a favourites count, read from the
    // end, without copying and re-sorting the whole history of every listing.
    const obs = byListing.get(v.current.id) ?? [];
    let last: ListingObservation | null = null;
    let prev: ListingObservation | null = null;
    for (let i = obs.length - 1; i >= 0; i--) {
      const o = obs[i]!;
      if (o.favorites === null) continue;
      if (!last) last = o;
      else {
        prev = o;
        break;
      }
    }
    if (!last || !prev) continue;
    if (now - last.at > freshDays * DAY) continue;
    const gained = last.favorites! - prev.favorites!;
    if (gained > 0) out.push({ itemId: v.item.id, gained, now: last.favorites!, since: prev.at });
  }
  return out.sort((a, b) => b.gained - a.gained);
}
