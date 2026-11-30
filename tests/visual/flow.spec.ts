import { loadDemo, test } from '../e2e/fixtures';

/** Flux screenshots (demo data): the front door, a decision opened with its price explored, two intents answered. */
const OUT = process.env.SHOTS ?? '.output/flow-shots';
test.use({ vintedWrites: 'OFF' });

test('flux screens', async ({ context, base }) => {
  test.setTimeout(300_000);
  const page = await context.newPage();
  await loadDemo(page, base);
  for (const p of context.pages()) if (p !== page) await p.close();
  await page.bringToFront();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => (location.hash = '#/flow'));
  await page.getByTestId('flow-queue').waitFor();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/f1-flux.png` });
  // A price decision opened: its reasons and its consequences.
  const row = page.locator('[data-testid="flow-row"][data-action="SET_PRICE"], [data-testid="flow-row"][data-action="SMALL_DROP"]').first();
  await row.getByRole('button', { name: 'Pourquoi' }).click();
  await row.getByTestId('flow-explore').waitFor();
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/f2-explore.png` });
  await page.getByTestId('flow-ask').fill('libérer 300 €');
  await page.keyboard.press('Enter');
  await page.getByTestId('flow-cash-plan').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/f3-free-cash.png` });
  await page.getByTestId('flow-ask').fill('objectif 1 000 € par mois');
  await page.keyboard.press('Enter');
  await page.getByTestId('flow-goal').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/f4-goal.png` });
});
