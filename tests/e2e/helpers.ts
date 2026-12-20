import { expect, type Page } from '@playwright/test';

/** テストの「今」。日本時間 2027-03-10 12:00（架空データはこの日を基準に作っている） */
export const NOW = new Date('2027-03-10T03:00:00Z');

/** 日時を固定してからページを開き、部品（アイランド）が動き出すまで待つ */
export async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  await expect(page.locator('astro-island[ssr][client="load"]')).toHaveCount(0);
}

/** トップを開き、URL の条件と「今」を読み込み終えるまで待つ */
export async function openTop(page: Page, path = '/'): Promise<void> {
  await open(page, path);
  await expect(page.getByTestId('search-app')).toHaveAttribute('data-ready', '1');
}

/** トップの結果に出ているシリーズの id */
export function resultIds(page: Page) {
  return page.getByTestId('results').getByTestId('series-card');
}

/** スマホでは絞り込みのシートを開く（パソコンでは常に出ている） */
export async function openFilters(page: Page): Promise<void> {
  const button = page.getByTestId('open-filters');
  if (await button.isVisible()) await button.click();
}

/** スマホでは絞り込みのシートを閉じる */
export async function closeFilters(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: /件の大会を見る$/ });
  if (await button.isVisible()) await button.click();
}

export async function expectIds(page: Page, ids: string[]): Promise<void> {
  await expect(resultIds(page)).toHaveCount(ids.length);
  expect(await resultIds(page).evaluateAll((cards) => cards.map((c) => c.getAttribute('data-series-id')))).toEqual(ids);
}
