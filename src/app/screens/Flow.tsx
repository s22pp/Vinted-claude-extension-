import { useEffect, useMemo, useRef, useState } from 'react';
import { repo } from '@/data/repo';
import { useI18n } from '@/i18n';
import { buyingPlan, goalPlan, goalProgress } from '@/intelligence/goal';
import {
  type FlowEntry,
  type FlowFilter,
  type MoneyBand,
  briefOf,
  buildFlow,
  freeCashPlan,
  matchesFilter,
  moneyBands,
  parseIntent,
  priceConsequence,
} from '@/intelligence/flow';
import type { ItemIntel } from '@/intelligence/decision';
import { useToast } from '@/ui/components/overlays';
import { ConfidenceMeter } from '@/ui/components/primitives';
import '@/ui/styles/flow.css';
import { InlineCost } from '../components/forms';
import { PRICE_ACTIONS, acceptRecommendation, useRecoText } from '../components/domain';
import { go, useEra } from '../state';

/**
 * Flux — ERA's front door. Not a dashboard: what the business is in one sentence, where the money sits, and ONE queue
 * of what needs the seller, ranked by urgency then money at stake (src/intelligence/flow.ts, ADR-009). The keyboard
 * runs it (J/K, Entrée, E, S, X, /); the seller can also say what they want (« libérer 300 € », « objectif 1 000 € »).
 */

type Band = MoneyBand['key'];
type View = { kind: 'ALL' } | { kind: 'FILTER'; filter: FlowFilter } | { kind: 'BAND'; band: Band } | { kind: 'SEARCH'; text: string };

const BAND_DAYS: Record<Band, [number, number]> = { '0-30': [0, 30], '30-60': [30, 60], '60-90': [60, 90], '90+': [90, Infinity] };

function inView(f: FlowEntry, v: View): boolean {
  if (v.kind === 'ALL') return true;
  if (v.kind === 'FILTER') return matchesFilter(f, v.filter);
  if (v.kind === 'BAND') {
    const [lo, hi] = BAND_DAYS[v.band];
    return f.action !== 'SHIP' && f.daysHeld !== null && f.daysHeld >= lo && f.daysHeld < hi;
  }
  const q = v.text.toLowerCase();
  return f.title.toLowerCase().includes(q);
}

export function Flow() {
  const era = useEra();
  const { t, money } = useI18n();
  const text = useRecoText();
  const toast = useToast();
  const flow = useMemo(() => buildFlow(era.intel, era.sales), [era.intel, era.sales]);
  const brief = useMemo(() => briefOf(flow, era.sales, era.capital, era.now), [flow, era.sales, era.capital, era.now]);
  const bands = useMemo(() => moneyBands(era.capital), [era.capital]);
  const [ask, setAsk] = useState('');
  const [asked, setAsked] = useState('');
  const intent = useMemo(() => parseIntent(asked), [asked]);
  const [view, setView] = useState<View>({ kind: 'ALL' });
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const askRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const rows = useMemo(() => flow.filter((f) => inView(f, view)), [flow, view]);
  const cur = rows[Math.min(sel, rows.length - 1)] ?? null;

  const submit = (raw: string) => {
    setAsked(raw);
    const i = parseIntent(raw);
    setSel(0);
    setOpen(null);
    if (i.kind === 'FILTER') setView({ kind: 'FILTER', filter: i.filter });
    else if (i.kind === 'SEARCH') setView({ kind: 'SEARCH', text: i.text });
    else setView({ kind: 'ALL' });
  };
  const reset = () => {
    setAsk('');
    submit('');
  };

  const act = async (f: FlowEntry) => {
    if (f.action === 'SHIP') return go('parcels');
    if (f.action === 'ADD_COST') return setOpen(f.key);
    const r = f.reco;
    if (r && PRICE_ACTIONS.includes(r.action) && typeof r.actionParams.price === 'number') {
      setBusy(f.key);
      try {
        await acceptRecommendation(r, era);
        toast('success', t('reco.applied'), t('reco.appliedHint'));
      } finally {
        setBusy(null);
      }
      return;
    }
    if (f.itemId) go(`item/${f.itemId}`);
  };
  const decide = async (f: FlowEntry, outcome: 'SNOOZED' | 'DISMISSED') => {
    if (!f.reco) return;
    await repo.recordDecision(f.reco.key, f.reco.itemId, f.reco.action, outcome);
    toast('info', t(outcome === 'SNOOZED' ? 'flow.snoozed' : 'flow.dismissed'));
  };

  // The keyboard runs the queue; typing in a field is never taken for a command.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        askRef.current?.focus();
      } else if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setSel((s) => Math.min(rows.length - 1, s + 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((s) => Math.max(0, s - 1));
      } else if (e.key === 'Enter' && cur && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
        e.preventDefault();
        void act(cur);
      } else if (e.key === 'e' && cur) setOpen((o) => (o === cur.key ? null : cur.key));
      else if (e.key === 's' && cur) void decide(cur, 'SNOOZED');
      else if (e.key === 'x' && cur) void decide(cur, 'DISMISSED');
      else if (e.key === 'Escape') reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const total = bands.reduce((a, b) => a + b.cents, 0);
  const suggestions = [
    brief.dormant ? t('flow.suggestFree', { v: money(Math.round(brief.dormant / 2 / 100) * 100) }) : null,
    t('flow.suggestDormant'),
    t('flow.suggestGoal'),
  ].filter((x): x is string => !!x);

  return (
    <div className="flow" data-testid="flow">
      <h1 className="sr-only">{t('flow.title')}</h1>
      <form
        className="flow__ask"
        onSubmit={(e) => {
          e.preventDefault();
          submit(ask);
        }}
      >
        <span className="flow__prompt" aria-hidden="true">
          ›
        </span>
        <input ref={askRef} value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={t('flow.ask')} aria-label={t('flow.ask')} data-testid="flow-ask" spellCheck={false} />
        {asked && (
          <button type="button" className="flow__clear" onClick={reset}>
            {t('flow.clear')}
          </button>
        )}
      </form>
      {!asked && (
        <div className="flow__suggest">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setAsk(s);
                submit(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <p className="flow__brief" data-testid="flow-brief">
        {t('flow.b.profit', { v: money(brief.profit30), n: brief.sales30 })}
        {brief.unknownProfit30 > 0 && <span className="flow__unknown">{t('flow.b.unknown', { n: brief.unknownProfit30 })}</span>}{' '}
        {brief.invested !== null && (
          <>
            {t('flow.b.capital', { v: money(brief.invested) })}
            {brief.dormant ? (
              <>
                {', '}
                <button type="button" className="flow__fig" onClick={() => setView({ kind: 'FILTER', filter: 'DORMANT' })}>
                  {t('flow.b.dormant', { v: money(brief.dormant) })}
                </button>
              </>
            ) : null}
            {'. '}
          </>
        )}
        {brief.toShip > 0 && (
          <>
            <button type="button" className="flow__fig flow__fig--now" onClick={() => setView({ kind: 'FILTER', filter: 'SHIP' })}>
              {t('flow.b.ship', { n: brief.toShip, v: money(brief.toShipCents) })}
            </button>
            {', '}
          </>
        )}
        <button type="button" className="flow__fig" onClick={() => setView({ kind: 'ALL' })}>
          {t('flow.b.decisions', { n: brief.decisions })}
        </button>
        {'.'}
      </p>

      {total > 0 && (
        <div className="flow__map" data-testid="flow-map" role="group" aria-label={t('flow.mapLabel')}>
          {bands.map((b) => (
            <button
              key={b.key}
              type="button"
              className={`flow__band flow__band--${b.key.replace('+', 'p')}${view.kind === 'BAND' && view.band === b.key ? ' is-on' : ''}`}
              style={{ flexGrow: Math.max(b.cents, total * 0.06) }}
              onClick={() => setView(view.kind === 'BAND' && view.band === b.key ? { kind: 'ALL' } : { kind: 'BAND', band: b.key })}
              aria-pressed={view.kind === 'BAND' && view.band === b.key}
            >
              <span className="flow__band-k">{t(`flow.band.${b.key}`)}</span>
              <span className="flow__band-v num">{money(b.cents)}</span>
              <span className="flow__band-n">{t('flow.items', { n: b.count })}</span>
            </button>
          ))}
          <div className="flow__cash">
            <span className="flow__band-k">{t('flow.cash30')}</span>
            <span className="flow__band-v num">{money(brief.revenue30)}</span>
          </div>
        </div>
      )}

      {intent.kind === 'FREE_CASH' && <CashPlanPanel intel={era.intel} target={intent.cents} />}
      {intent.kind === 'GOAL' && <GoalPanel cents={intent.cents} />}

      <div className="flow__head">
        <span>{view.kind === 'ALL' ? t('flow.queue', { n: rows.length }) : t('flow.queueFiltered', { n: rows.length })}</span>
        {view.kind !== 'ALL' && (
          <button type="button" className="flow__clear" onClick={reset}>
            {t('flow.all')}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="flow__empty" data-testid="flow-empty">
          {t('flow.empty')}
        </p>
      ) : (
        <ol className="flow__queue" ref={listRef} data-testid="flow-queue" aria-label={t('flow.queueLabel')}>
          {rows.map((f, k) => {
            const selected = k === Math.min(sel, rows.length - 1);
            const expanded = open === f.key;
            const r = f.reco;
            const what = f.action === 'SHIP' ? t('flow.ship') : r ? text.action(r) : '';
            return (
              <li key={f.key} className={`flow__row${selected ? ' is-sel' : ''}${expanded ? ' is-open' : ''} flow__row--${f.urgency.toLowerCase()}`} aria-selected={selected} data-testid="flow-row" data-action={f.action} onClick={() => setSel(k)}>
                <div className="flow__line">
                  <span className="flow__stake">
                    <span className="num">{f.stake.cents === null ? '—' : money(f.stake.cents)}</span>
                    <span className="flow__basis">{t(`flow.basis.${f.stake.basis}`)}</span>
                  </span>
                  <span className="flow__what">
                    <span className="flow__verb">{what}</span>
                    <span className="flow__title">{f.title}</span>
                    {r && <span className="flow__why">{text.coded(r.why[0]!)}</span>}
                  </span>
                  <span className="flow__conf">{r ? <ConfidenceMeter level={r.confidence} /> : <span className="flow__tag">{t('flow.buyerWaits')}</span>}</span>
                  <span className="flow__act">
                    <button type="button" className="btn btn--primary btn--sm" disabled={busy === f.key} onClick={() => void act(f)} data-testid="flow-act">
                      {primaryLabel(f, t, money)}
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(expanded ? null : f.key)} aria-expanded={expanded}>
                      {t('flow.why')}
                    </button>
                  </span>
                </div>
                {expanded && <Detail f={f} intel={f.itemId ? era.intelById.get(f.itemId) ?? null : null} onDecide={(o) => void decide(f, o)} />}
              </li>
            );
          })}
        </ol>
      )}
      <p className="flow__keys" aria-hidden="true">
        {t('flow.keys')}
      </p>
    </div>
  );
}

function primaryLabel(f: FlowEntry, t: ReturnType<typeof useI18n>['t'], money: ReturnType<typeof useI18n>['money']): string {
  if (f.action === 'SHIP') return t('flow.do.SHIP');
  if (f.action === 'ADD_COST') return t('flow.do.ADD_COST');
  if (f.reco && PRICE_ACTIONS.includes(f.reco.action) && typeof f.reco.actionParams.price === 'number') return t('flow.do.price', { v: money(f.reco.actionParams.price) });
  return t('flow.do.open');
}

/** The reasons in full, and — for a price — its consequences explored before deciding. */
function Detail({ f, intel, onDecide }: { f: FlowEntry; intel: ItemIntel | null; onDecide: (o: 'SNOOZED' | 'DISMISSED') => void }) {
  const { t } = useI18n();
  const text = useRecoText();
  const r = f.reco;
  return (
    <div className="flow__detail" data-testid="flow-detail">
      {r && (
        <ul className="flow__reasons">
          {r.why.map((w) => (
            <li key={w.code}>{text.coded(w)}</li>
          ))}
          <li className="flow__impact">{text.coded(r.impact)}</li>
          {r.alternative && <li className="flow__alt">{text.coded(r.alternative)}</li>}
        </ul>
      )}
      {f.action === 'ADD_COST' && f.itemId && (
        <div className="flow__cost">
          <span>{t('flow.costAsk')}</span>
          <InlineCost itemId={f.itemId} />
        </div>
      )}
      {r && intel && PRICE_ACTIONS.includes(r.action) && <Explore r={r} intel={intel} />}
      <div className="flow__detail-foot">
        {f.itemId && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => go(`item/${f.itemId}`)}>
            {t('flow.openItem')}
          </button>
        )}
        {r && (
          <>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onDecide('SNOOZED')}>
              {t('reco.snooze')}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onDecide('DISMISSED')}>
              {t('reco.dismiss')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Move the price, see what follows: margin, ROI, where it sits among the comparables, the expected days. */
function Explore({ r, intel }: { r: NonNullable<FlowEntry['reco']>; intel: ItemIntel }) {
  const { t, money } = useI18n();
  const era = useEra();
  const toast = useToast();
  const advised = typeof r.actionParams.price === 'number' ? r.actionParams.price : (intel.view.askPrice ?? 0);
  const opts = intel.pricing?.status === 'OK' ? intel.pricing.options : [];
  const lo = Math.max(100, Math.min(advised, ...opts.map((o) => o.range.min), Math.round(advised * 0.6)));
  const hi = Math.max(advised, ...opts.map((o) => o.range.max), Math.round((intel.view.askPrice ?? advised) * 1.3));
  const [price, setPrice] = useState(advised);
  const c = priceConsequence(intel, price);
  const below = intel.view.cost !== null && price < intel.view.cost;
  return (
    <div className="flow__explore" data-testid="flow-explore">
      <label className="flow__slider">
        <span>{t('flow.x.price')}</span>
        <input type="range" min={lo} max={hi} step={100} value={price} onChange={(e) => setPrice(Number(e.target.value))} aria-label={t('flow.x.price')} data-testid="flow-price" />
        <span className="num flow__x-price">{money(price)}</span>
      </label>
      <dl className="flow__x">
        <div>
          <dt>{t('flow.x.margin')}</dt>
          <dd className={`num${below ? ' t-neg' : ''}`} data-testid="flow-margin">
            {c.marginCents === null ? t('flow.x.costUnknown') : money(c.marginCents, { sign: true })}
          </dd>
        </div>
        <div>
          <dt>{t('flow.x.roi')}</dt>
          <dd className="num">{c.roi === null ? '—' : `${Math.round(c.roi * 100)} %`}</dd>
        </div>
        <div>
          <dt>{t('flow.x.market')}</dt>
          <dd>{c.cheaperThan === null ? t('flow.x.noMarket') : t('flow.x.cheaper', { p: Math.round(c.cheaperThan * 100), n: c.comparables })}</dd>
        </div>
        <div>
          <dt>{t('flow.x.days')}</dt>
          <dd>{c.days ? t('flow.x.daysRange', { a: c.days.min, b: c.days.max }) : t('flow.x.daysUnknown')}</dd>
        </div>
      </dl>
      <button
        type="button"
        className="btn btn--primary btn--sm"
        onClick={async () => {
          await acceptRecommendation(r, era, price);
          toast('success', t('reco.applied'), t('reco.appliedHint'));
        }}
        data-testid="flow-apply-price"
      >
        {t('flow.do.price', { v: money(price) })}
      </button>
    </div>
  );
}

/** « Libérer X € »: the articles to sell fast, the margin it costs, said as an estimate. */
function CashPlanPanel({ intel, target }: { intel: readonly ItemIntel[]; target: number }) {
  const { t, money } = useI18n();
  const toast = useToast();
  const plan = useMemo(() => freeCashPlan(intel, target), [intel, target]);
  return (
    <section className="flow__plan" data-testid="flow-cash-plan" aria-label={t('flow.cash.title', { v: money(target) })}>
      <p className="flow__plan-head">
        {plan.lines.length === 0
          ? t('flow.cash.none')
          : t(plan.reached ? 'flow.cash.reached' : 'flow.cash.short', { n: plan.lines.length, v: money(plan.cashCents), g: money(plan.givenUpCents), t: money(target) })}
      </p>
      <ol className="flow__plan-lines">
        {plan.lines.slice(0, 12).map((l) => (
          <li key={l.itemId}>
            <button type="button" className="flow__plan-title" onClick={() => go(`item/${l.itemId}`)}>
              {l.title}
            </button>
            <span className="num">{money(l.priceCents)}</span>
            <span className="num t-faint">{l.givenUpCents ? money(-l.givenUpCents) : '—'}</span>
            <span className="t-faint">{l.fastDays ? t('flow.x.daysRange', { a: l.fastDays.min, b: l.fastDays.max }) : t(`flow.cash.basis.${l.priceBasis}`)}</span>
          </li>
        ))}
      </ol>
      {plan.lines.length > 0 && (
        <div className="flow__plan-foot">
          <span className="t-small t-faint">{t('flow.cash.caveat')}</span>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={async () => {
              for (const l of plan.lines) await repo.updatePrice(l.itemId, l.priceCents);
              toast('success', t('flow.cash.applied', { n: plan.lines.length }), t('reco.appliedHint'));
            }}
          >
            {t('flow.cash.apply', { n: plan.lines.length })}
          </button>
        </div>
      )}
    </section>
  );
}

/** « Objectif X € par mois »: what it takes in sales, listings and buying, from the seller's own pace. */
function GoalPanel({ cents }: { cents: number }) {
  const era = useEra();
  const { t, money } = useI18n();
  const progress = goalProgress({ kind: 'PROFIT', cents }, era.sales, era.views, era.now);
  const plan = goalPlan(progress, era.views, era.now);
  const buy = plan ? buyingPlan(plan, era.sales, era.now) : null;
  return (
    <section className="flow__plan" data-testid="flow-goal" aria-label={t('flow.goal.title', { v: money(cents) })}>
      {!plan ? (
        <p className="flow__plan-head">{t('flow.goal.noData')}</p>
      ) : (
        <>
          <p className="flow__plan-head">{t('flow.goal.head', { v: money(cents), s: plan.salesPerMonth, f: plan.factor ?? '—', c: plan.current.sales30 })}</p>
          <ul className="flow__goal">
            <li>{plan.listingsNeeded === null ? t('flow.goal.listingsUnknown') : t('flow.goal.listings', { n: plan.listingsNeeded, c: plan.current.listed })}</li>
            <li>{t('flow.goal.perWeek', { n: plan.perWeek, c: plan.current.perWeek })}</li>
            {buy?.budgetPerWeekCents != null && <li>{t('flow.goal.budget', { v: money(buy.budgetPerWeekCents), c: money(buy.capitalNeededCents ?? 0), n: buy.medianCost?.n ?? 0 })}</li>}
          </ul>
          <p className="t-small t-faint">{t('flow.goal.caveat', { n: progress.perSale?.n ?? 0 })}</p>
        </>
      )}
    </section>
  );
}
