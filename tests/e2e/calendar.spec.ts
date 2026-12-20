// カレンダー。パソコンは月表示（横棒）、スマホは月ごとのリスト表示
import { expect, test } from '@playwright/test';
import { open } from './helpers.ts';

test.describe('パソコン', () => {
  test.skip(({ isMobile }) => isMobile, 'パソコンの月表示だけ');

  test('今月を月表示で1つだけ描き、横棒から詳細へ移れる', async ({ page }) => {
    await open(page, '/calendar');
    const calendar = page.getByTestId('calendar');
    await expect(calendar.getByRole('heading', { name: '2027年3月' })).toBeVisible();
    // 月の表が二重に描かれていないこと（見出しの行 + 本体）
    await expect(calendar.getByRole('rowgroup')).toHaveCount(2);
    await expect(page.getByTestId('calendar-count')).toHaveText('7件のシリーズ');
    const bar = calendar.locator('a[href="/series/test-asia-open-2027"]');
    await expect(bar.first()).toBeVisible();
    await bar.first().click();
    await expect(page).toHaveURL(/\/series\/test-asia-open-2027$/);
  });

  test('表示中の月に大会が無ければ、次に大会がある月へ移れる', async ({ page }) => {
    await open(page, '/calendar?region=north_america');
    const calendar = page.getByTestId('calendar');
    await expect(calendar.getByRole('heading', { name: '2027年3月' })).toBeVisible();
    await page.getByRole('button', { name: '次に大会がある月へ（Test Vegas Classic 2027、6/1〜）' }).click();
    await expect(calendar.getByRole('heading', { name: '2027年6月' })).toBeVisible();
    await expect(calendar.locator('a[href="/series/test-vegas-classic-2027"]').first()).toBeVisible();
  });

  test('月表示の前後の日に出ている大会は「表示中」とみなす', async ({ page }) => {
    // 3月の表は 4/10 まで出ているので、4/10 開始の大会の横棒が見える
    await open(page, '/calendar?region=europe');
    const calendar = page.getByTestId('calendar');
    await expect(calendar.getByRole('heading', { name: '2027年3月' })).toBeVisible();
    await expect(calendar.locator('a[href="/series/test-euro-series-2027"]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^次に大会がある月へ/ })).toHaveCount(0);
  });
});

test.describe('スマホ', () => {
  test.skip(({ isMobile }) => !isMobile, 'スマホのリスト表示だけ');

  test('月ごとのリストで、大会を1回ずつ会期つきで出す', async ({ page }) => {
    await open(page, '/calendar');
    const calendar = page.getByTestId('calendar');
    await expect(calendar.getByRole('heading', { name: '2027年3月' })).toBeVisible();
    const items = calendar.locator('a[href^="/series/"]');
    await expect(items).toHaveText(['Test Cancelled Cup 2027（3/15〜3/18）', 'Test Asia Open 2027（3/20〜3/28）']);
  });

  test('その月に大会が無ければ、次に大会がある月へ移れる', async ({ page }) => {
    await open(page, '/calendar?region=europe');
    const calendar = page.getByTestId('calendar');
    await expect(calendar.getByText('この月に開催される大会はありません')).toBeVisible();
    await page.getByRole('button', { name: '次に大会がある月へ（Test Euro Series 2027、4/10〜）' }).click();
    await expect(calendar.getByRole('heading', { name: '2027年4月' })).toBeVisible();
    await expect(calendar.locator('a[href^="/series/"]')).toHaveText(['Test Euro Series 2027（4/10〜4/20）']);
  });
});
