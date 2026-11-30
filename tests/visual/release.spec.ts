import { loadDemo, test } from '../e2e/fixtures';

/**
 * Release screenshots (demo data, labelled DÉMO on screen): the screens a seller opens first, in the Midnight theme at
 * a MacBook's width, plus the import merge and ERA Shield. Pictures to look at, not assertions.
 *   SHOTS=<dir> ERA_DSF=2 npx playwright test -c tests/visual/playwright.config.ts release
 */
const OUT = process.env.SHOTS ?? '.output/release-shots';
// As installed: ERA Shield off (the e2e harness turns it on for its own scenarios).
test.use({ vintedWrites: 'OFF' });

test('release screens', async ({ context, base }) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await loadDemo(page, base);
  for (const p of context.pages()) if (p !== page) await p.close();
  await page.bringToFront();
  await page.setViewportSize({ width: 1440, height: 900 });
  const shot = async (name: string, hash: string, ready: string, theme: 'dark' | 'light' = 'dark') => {
    await page.evaluate((h) => (location.hash = h), hash);
    await page.locator(ready).first().waitFor({ timeout: 20_000 });
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  };
  await shot('01-today', '#/today', '[data-testid="today-bento"]');
  await shot('02-stock', '#/stock', 'tbody tr[aria-rowindex]');
  await page.locator('tbody tr[aria-rowindex]').first().click();
  await page.locator('h1.item-title').waitFor();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/03-item.png` });
  await shot('04-sales', '#/sales', '[data-testid="sales-hero"]');
  await shot('05-accounting', '#/accounting', 'main h1');
  await shot('06-capital', '#/capital', 'main h1');
  await shot('07-settings-shield', '#/settings', '[data-testid="write-gate"]');
  await page.getByTestId('write-gate').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/07-settings-shield.png` });

  // The import merge, as the seller sees it: the same sheet twice (test fixture: two made-up articles).
  await page.evaluate(() => (location.hash = '#/stock'));
  await page.locator('tbody tr[aria-rowindex]').first().waitFor();
  const sheet = { name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from('Titre;Marque;Prix achat;Prix\r\nVeste Harrington M;Baracuta;18,50;59\r\nPull marin L;Saint James;;\r\n') };
  for (const k of [1, 2]) {
    await page.getByRole('button', { name: 'Importer CSV / JSON' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input[type=file]').setInputFiles(sheet);
    await dialog.getByTestId('import-merged').waitFor();
    await page.waitForTimeout(600);
    await dialog.screenshot({ path: `${OUT}/08-import-${k === 1 ? 'first' : 'again'}.png` });
    await page.keyboard.press('Escape');
  }
  await shot('09-today-light', '#/today', '[data-testid="today-bento"]', 'light');
});
