import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { loadDemo, test } from '../e2e/fixtures';

/**
 * Flux against Aujourd'hui, on the same demo account, measured the same way (scripted, in Chrome, built extension):
 *  - open: from the change of page to the first decision the seller can act on, painted;
 *  - above the fold (1440 × 900): figures shown (text with a digit) and decisions one click away;
 *  - apply a price decision: the interactions a seller needs, and the time, until ERA confirms it.
 * Run: npx playwright test -c playwright.perf.config.ts flow-vs-today  (ERA_PERF_OUT=<file> keeps the numbers)
 */
const REPS = 6;
test.use({ vintedWrites: 'OFF' });

const waitPainted = (page: Page, sel: string) =>
  page.evaluate(
    (s) =>
      new Promise<number>((res, rej) => {
        const t0 = performance.now();
        const tick = () => {
          if (document.querySelector(s)) return requestAnimationFrame(() => res(performance.now() - t0));
          if (performance.now() - t0 > 15_000) return rej(new Error(`not painted in 15 s: ${s}`));
          requestAnimationFrame(tick);
        };
        tick();
      }),
    sel,
  );

const foldCounts = (page: Page, decisionSel: string) =>
  page.evaluate((dsel) => {
    const inView = (r: DOMRect) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    const main = document.getElementById('main')!;
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    let figures = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!/\d/.test(n.textContent ?? '')) continue;
      const el = n.parentElement!;
      if (getComputedStyle(el).visibility === 'hidden' || el.closest('[aria-hidden="true"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      if (inView(range.getBoundingClientRect())) figures++;
    }
    const decisions = [...document.querySelectorAll(dsel)].filter((e) => inView(e.getBoundingClientRect())).length;
    return { figures, decisions };
  }, decisionSel);

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

test('Flux vs Aujourd’hui', async ({ context, base }) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await loadDemo(page, base);
  for (const p of context.pages()) if (p !== page) await p.close();
  await page.bringToFront();
  await page.setViewportSize({ width: 1440, height: 900 });
  const screens = { today: { hash: '#/today', first: '.prio__item' }, flow: { hash: '#/flow', first: '[data-testid="flow-act"]' } } as const;
  const report: Record<string, unknown> = {};
  for (const [name, s] of Object.entries(screens)) {
    console.log('measuring', name);
    const open: number[] = [];
    for (let k = 0; k <= REPS; k++) {
      await page.evaluate(() => (location.hash = '#/settings'));
      await page.locator('[data-testid="backup"]').waitFor();
      await page.waitForTimeout(300);
      await page.evaluate((h) => (location.hash = h), s.hash);
      const ms = await waitPainted(page, s.first);
      if (k > 0) open.push(ms);
    }
    await page.waitForTimeout(1500);
    report[name] = { openMs: { median: Math.round(median(open)), runs: open.map(Math.round) }, aboveFold: await foldCounts(page, name === 'flow' ? '[data-testid="flow-act"]' : '.prio__item, .reco__foot .btn--primary') };
  }

  // Apply a price decision. From Aujourd'hui, the way the app leads: Stock → « Baisse à faire » → the article → Appliquer.
  const applied = () => page.getByText('Recommandation appliquée').first().waitFor({ timeout: 20_000 });
  await page.evaluate(() => (location.hash = '#/today'));
  await page.locator('.prio__item').first().waitFor();
  let clicks = 0;
  let t0 = Date.now();
  console.log('apply from today');
  await page.locator('.sidebar a[href="#/stock"]').first().click();
  clicks++;
  await page.getByRole('button', { name: /^Baisse à faire/ }).click();
  clicks++;
  await page.locator('tbody tr[aria-rowindex]').first().click();
  clicks++;
  await page.getByRole('button', { name: 'Marquer appliqué' }).first().click();
  clicks++;
  await applied();
  report.applyFromToday = { interactions: clicks, ms: Date.now() - t0 };

  await page.evaluate(() => (location.hash = '#/flow'));
  await page.getByTestId('flow-queue').waitFor();
  await page.waitForTimeout(800);
  t0 = Date.now();
  await page.locator('[data-testid="flow-row"][data-action="SET_PRICE"], [data-testid="flow-row"][data-action="SMALL_DROP"]').first().getByTestId('flow-act').click();
  await applied();
  report.applyFromFlow = { interactions: 1, ms: Date.now() - t0 };

  console.log(JSON.stringify(report, null, 2));
  if (process.env.ERA_PERF_OUT) writeFileSync(process.env.ERA_PERF_OUT, JSON.stringify(report, null, 2));
});
