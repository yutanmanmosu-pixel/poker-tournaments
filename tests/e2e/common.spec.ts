// 全ページ共通: 免責文・法令の注意・noindex、幅375pxで崩れないこと、404、robots.txt
import { expect, test } from '@playwright/test';
import { open } from './helpers.ts';

const PAGES = ['/', '/calendar', '/about', '/series/test-asia-open-2027', '/series/test-island-festival-2027', '/no-such-page'];

for (const path of PAGES) {
  test(`${path}: 免責文・法令の注意・noindex を出す`, async ({ page }) => {
    await open(page, path);
    await expect(page.getByTestId('disclaimer')).toContainText(
      '本サイトの大会情報は、AIが公開情報をもとに自動で収集・整理したものです。',
    );
    await expect(page.getByTestId('disclaimer')).toContainText('円換算額は参考値です（為替レート: 2027-03-09時点）。');
    await expect(page.getByTestId('legal-note')).toContainText('日本国内からオンラインカジノやオンラインポーカーで賭博をすることは犯罪です。');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });

  test(`${path}: 横にはみ出さない`, async ({ page }) => {
    await open(page, path);
    // カレンダーは描き終わるのを待つ
    if (path === '/calendar') await expect(page.getByTestId('calendar').getByRole('heading')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('存在しないページは 404 を返す', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ページが見つかりません');
});

test('公開前は robots.txt で全体を除ける', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(await response.text()).toBe('User-agent: *\nDisallow: /\n');
});

test('換算レートが無い通貨は、その旨をフッターに出す', async ({ page }) => {
  await open(page, '/about');
  await expect(page.getByRole('heading', { name: '換算レート（2027-03-09時点）' })).toBeVisible();
  await expect(page.getByTestId('fx-rates')).toContainText('TWD: 為替データが無いため円換算していません');
  await expect(page.getByTestId('fx-rates')).toContainText('100 KRW = 11.00円');
});
