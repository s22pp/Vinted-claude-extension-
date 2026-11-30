import { it } from 'vitest';
import { computeCore, computeDerived, computeEraData, computeIntel } from '@/app/era-data';
import { bigInputs } from './fixture';
import { time } from './timing';

/**
 * 10 000 articles (6 000 in stock, 4 000 sold), 20 reads per live listing, an analysis on 3 listings out of 4.
 * Synthetic data, engines only (no IndexedDB, no rendering): a lower bound on what the dashboard costs, not the
 * application's latency in Chrome.
 */
it('dashboard state on 10 000 articles', () => {
  const input = bigInputs(undefined, { stock: 6_000, sold: 4_000, readsPerListing: 20 });
  console.log(`data: ${input.items!.length} items, ${input.listings!.length} listings, ${input.sales!.length} sales, ${input.observations!.length} observations, ${input.analyses!.length} analyses`);
  time('10k · computeEraData — everything from the rows', () => computeEraData(input), 7, 2);
  const core = computeCore(input);
  const layer = computeIntel(core, input);
  time('10k · core layer (articles, listings, sales changed)', () => computeCore(input), 7, 2);
  time('10k · intel layer (analyses, observations changed)', () => computeIntel(core, input), 7, 2);
  // The line above reuses one observations array, so its grouping by listing is cached after the first call; a new
  // import gives a new array and the grouping is redone once: this is that cost.
  time('10k · intel layer, observations re-read (grouping redone)', () => computeIntel(core, { ...input, observations: input.observations!.slice() }), 7, 2);
  time('10k · derived layer only (a sheet saved, a decision taken)', () => computeDerived(core, layer, { ...input, ready: true }), 7, 2);
  const mem = process.memoryUsage();
  console.log(`heap used ${(mem.heapUsed / 1e6).toFixed(0)} MB · rss ${(mem.rss / 1e6).toFixed(0)} MB`);
});
