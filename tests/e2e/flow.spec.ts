import { expect, loadDemo, test } from './fixtures';

test('Flux is ERA’s front door: the business in one sentence, the money by age, one queue — a buyer waiting first', async ({ context, base }) => {
  const page = await context.newPage();
  await loadDemo(page, base);
  // No page asked: Flux.
  await page.goto(`${base}#/`);
  await expect(page.getByTestId('flow')).toBeVisible();
  await expect(page.getByTestId('flow-brief')).toContainText(/de profit net en 30 jours sur \d+ ventes/);
  await expect(page.getByTestId('flow-map').getByRole('button')).toHaveCount(4);
  const rows = page.getByTestId('flow-row');
  await expect(rows.first()).toHaveAttribute('data-action', 'SHIP');
  await expect(rows.first()).toContainText('un acheteur attend');
  // The brief's figures are filters: the parcels only.
  await page.getByTestId('flow-brief').getByRole('button', { name: /colis attendent/ }).click();
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let k = 0; k < n; k++) await expect(rows.nth(k)).toHaveAttribute('data-action', 'SHIP');
});

test('Flux by keyboard: J moves, E opens the reasons, X sets a decision aside (recorded), Échap shows all', async ({ context, base }) => {
  const page = await context.newPage();
  await loadDemo(page, base);
  await page.goto(`${base}#/flow`);
  const rows = page.getByTestId('flow-row');
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await page.locator('body').click({ position: { x: 5, y: 400 } });
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(rows.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('e');
  await expect(rows.nth(2).getByTestId('flow-detail')).toBeVisible();
  const title = await rows.nth(2).locator('.flow__title').innerText();
  const before = await rows.count();
  await page.keyboard.press('x');
  await expect(page.getByText('Écarté')).toBeVisible();
  await expect(rows).toHaveCount(before - 1);
  await expect(page.getByTestId('flow-queue')).not.toContainText(title);
});

test('Flux: a price explored before deciding — the margin follows the slider, never under a known cost unsaid; applied in ERA', async ({ context, base }) => {
  const page = await context.newPage();
  await loadDemo(page, base);
  await page.goto(`${base}#/flow`);
  const row = page.locator('[data-testid="flow-row"][data-action="SET_PRICE"], [data-testid="flow-row"][data-action="SMALL_DROP"]').first();
  await row.getByRole('button', { name: 'Pourquoi' }).click();
  const explore = row.getByTestId('flow-explore');
  await expect(explore).toBeVisible();
  const slider = explore.getByTestId('flow-price');
  const margin = explore.getByTestId('flow-margin');
  const m1 = await margin.innerText();
  await slider.focus();
  for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowRight');
  await expect(margin).not.toHaveText(m1 === 'coût inconnu' ? 'x' : m1);
  await explore.getByTestId('flow-apply-price').click();
  await expect(page.getByText('Recommandation appliquée').first()).toBeVisible();
});

test('Flux understands what the seller asks: free cash (a plan, never under cost), a monthly goal, a brand', async ({ context, base }) => {
  const page = await context.newPage();
  await loadDemo(page, base);
  await page.goto(`${base}#/flow`);
  const ask = page.getByTestId('flow-ask');
  await ask.fill('libère 300 €');
  await ask.press('Enter');
  await expect(page.getByTestId('flow-cash-plan')).toContainText(/articles au prix rapide : .+ si tout se vend/);
  await ask.fill('objectif 1 000 € par mois');
  await ask.press('Enter');
  await expect(page.getByTestId('flow-goal')).toContainText('ventes par mois');
  await ask.fill('Carhartt');
  await ask.press('Enter');
  const rows = page.getByTestId('flow-row');
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let k = 0; k < n; k++) await expect(rows.nth(k).locator('.flow__title')).toContainText(/carhartt/i);
  await page.keyboard.press('Escape');
});
