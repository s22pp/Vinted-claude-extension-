import { describe, expect, it } from 'vitest';
import { computeEraData } from '@/app/era-data';
import { DAY } from '@/domain/time';
import { amountIn, briefOf, buildFlow, freeCashPlan, matchesFilter, moneyBands, parseIntent, priceConsequence } from '@/intelligence/flow';
import { bigInputs } from '../bench/fixture';

// Test data only: a synthetic account (the demo generator), through the real engines.
const NOW = Date.UTC(2026, 8, 28, 12);
const era = computeEraData(bigInputs(NOW, { stock: 120, sold: 140, readsPerListing: 20 }));
const flow = buildFlow(era.intel, era.sales);

describe('ERA Flux: one queue of exceptions', () => {
  it('a buyer waiting comes first, then risk, then the rest — each tier by money at stake; nothing to do is not listed', () => {
    expect(flow.length).toBeGreaterThan(0);
    const rank = { NOW: 0, TODAY: 1, WEEK: 2 } as const;
    for (let k = 1; k < flow.length; k++) {
      const a = flow[k - 1]!;
      const b = flow[k]!;
      expect(rank[a.urgency]).toBeLessThanOrEqual(rank[b.urgency]);
      if (a.urgency === b.urgency) expect(a.stake.cents ?? -1).toBeGreaterThanOrEqual(b.stake.cents ?? -1);
    }
    expect(flow.some((f) => f.reco?.action === 'HOLD')).toBe(false);
    expect(new Set(flow.map((f) => f.key)).size).toBe(flow.length);
    // Every parcel to ship is in it, as cash waiting.
    const toShip = era.sales.filter((s) => s.sale.needsAction && s.sale.status !== 'REFUNDED');
    expect(flow.filter((f) => f.action === 'SHIP').map((f) => f.saleId).sort()).toEqual(toShip.map((s) => s.sale.id).sort());
    expect(flow.filter((f) => f.action === 'SHIP').every((f) => f.stake.basis === 'CASH' && f.urgency === 'NOW')).toBe(true);
  });

  it('money at stake says what it is: the known cost (capital), else the asking price — never a cost made up', () => {
    for (const f of flow) {
      if (f.action === 'SHIP' || !f.itemId) continue;
      const v = era.viewById.get(f.itemId)!;
      if (f.stake.basis === 'CAPITAL') expect(f.stake.cents).toBe(v.cost);
      if (f.stake.basis === 'PRICE') expect(f.stake.cents).toBe(v.askPrice);
      if (f.action === 'ADD_COST') expect(f.stake.basis).not.toBe('CAPITAL');
    }
  });

  it('the brief: profit of the last 30 days from known costs only; sales of unknown cost counted apart, never as 0', () => {
    const b = briefOf(flow, era.sales, era.capital, NOW);
    const recent = era.sales.filter((s) => s.sale.status === 'COMPLETED' && s.sale.soldAt >= NOW - 30 * DAY);
    expect(b.sales30).toBe(recent.length);
    expect(b.profit30).toBe(recent.reduce((a, s) => a + (s.profit ?? 0), 0));
    expect(b.unknownProfit30).toBe(recent.filter((s) => s.profit === null).length);
    expect(b.toShip + b.decisions).toBe(flow.length);
  });

  it('the money map: the stock capital by age, adding up to the capital ERA knows', () => {
    const bands = moneyBands(era.capital);
    expect(bands.map((b) => b.key)).toEqual(['0-30', '30-60', '60-90', '90+']);
    const invested = era.capital.invested.status === 'unknown' ? 0 : era.capital.invested.value;
    expect(bands.reduce((a, b) => a + b.cents, 0)).toBe(invested);
  });
});

describe('intent, in the seller’s words', () => {
  it.each([
    ['libère 300 €', { kind: 'FREE_CASH', cents: 30_000 }],
    ['Il me faut 2k de cash', { kind: 'FREE_CASH', cents: 200_000 }],
    ['objectif 2 000 € par mois', { kind: 'GOAL', cents: 200_000 }],
    ['mes colis à envoyer', { kind: 'FILTER', filter: 'SHIP' }],
    ['les articles qui dorment', { kind: 'FILTER', filter: 'DORMANT' }],
    ['coût manquant', { kind: 'FILTER', filter: 'COST' }],
    ['que republier ?', { kind: 'FILTER', filter: 'REPOST' }],
    ['baisses de prix', { kind: 'FILTER', filter: 'PRICE' }],
    ['Carhartt Detroit', { kind: 'SEARCH', text: 'Carhartt Detroit' }],
    ['   ', { kind: 'NONE' }],
  ])('« %s »', (q, want) => expect(parseIntent(q)).toEqual(want));

  it('amounts: euros with spaces, commas, « k »; none when there is no number', () => {
    expect(amountIn('1 500,50 €')).toBe(150_050);
    expect(amountIn('2k')).toBe(200_000);
    expect(amountIn('beaucoup')).toBeNull();
  });

  it('a filter keeps only its kind of decision', () => {
    for (const f of flow.filter((x) => matchesFilter(x, 'SHIP'))) expect(f.action).toBe('SHIP');
    for (const f of flow.filter((x) => matchesFilter(x, 'DORMANT'))) expect(f.daysHeld ?? 0).toBeGreaterThanOrEqual(60);
  });
});

describe('« libérer X € »: which articles to sell fast', () => {
  it('reaches the target with the least margin given up per euro; never under a known cost', () => {
    const plan = freeCashPlan(era.intel, 30_000);
    expect(plan.reached).toBe(true);
    expect(plan.cashCents).toBe(plan.lines.reduce((a, l) => a + l.priceCents, 0));
    expect(plan.cashCents).toBeGreaterThanOrEqual(30_000);
    // Minimal: without its last line the plan would not reach the target.
    expect(plan.cashCents - plan.lines.at(-1)!.priceCents).toBeLessThan(30_000);
    for (const l of plan.lines) if (l.costCents !== null) expect(l.priceCents).toBeGreaterThanOrEqual(l.costCents);
    const ratio = plan.lines.map((l) => l.givenUpCents / l.priceCents);
    for (let k = 1; k < ratio.length; k++) expect(ratio[k]!).toBeGreaterThanOrEqual(ratio[k - 1]!);
  });

  it('a target beyond the stock: every candidate listed, said as not reached; zero: nothing to sell', () => {
    const all = freeCashPlan(era.intel, 1e12);
    expect(all.reached).toBe(false);
    expect(all.lines.length).toBeGreaterThan(0);
    expect(freeCashPlan(era.intel, 0).lines).toEqual([]);
  });
});

describe('consequences of a price', () => {
  it('margin from the known cost only; the share of comparables cheaper falls as the price rises', () => {
    const i = era.intel.find((x) => x.analysis && x.view.cost !== null && x.view.askPrice !== null)!;
    const low = priceConsequence(i, 1_000);
    const high = priceConsequence(i, 50_000);
    expect(low.marginCents).toBe(1_000 - i.view.cost!);
    expect(low.cheaperThan!).toBeGreaterThanOrEqual(high.cheaperThan!);
    expect(low.comparables).toBe(i.analysis!.comparables.filter((c) => c.kept).length);
    const noCost = era.intel.find((x) => x.view.cost === null);
    if (noCost) expect(priceConsequence(noCost, 2_000)).toMatchObject({ marginCents: null, roi: null });
  });
});
