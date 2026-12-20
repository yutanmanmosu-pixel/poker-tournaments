// シリーズ詳細
import { expect, test } from '@playwright/test';
import { open } from './helpers.ts';

test('公式リンク・注意書き・誤り報告のリンクを出す', async ({ page }) => {
  await open(page, '/series/test-asia-open-2027');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Test Asia Open 2027');

  const official = page.getByRole('link', { name: '公式サイト', exact: true });
  await expect(official).toHaveAttribute('href', 'https://www.example.com/asia-open');
  await expect(official).toHaveAttribute('target', '_blank');
  await expect(official).toHaveAttribute('rel', /noopener/);
  await expect(page.getByRole('link', { name: '公式スケジュール（PDF）' })).toHaveAttribute(
    'href',
    'https://www.example.com/asia-open/schedule.pdf',
  );

  const notice = page.getByTestId('series-notice');
  await expect(notice).toContainText('この情報はAIによる自動収集です（最終確認: 2027-03-08 09:00 日本時間）');
  await expect(notice).toContainText('まだ十分に確認できていません');

  await expect(page.locator('[data-badge]')).toHaveText(['スケジュール公開', 'まもなく', 'NEW']);

  // 現地通貨の原額を主にして、円換算を「約」付きで添える（₩2,000,000 × 0.11円 = 22万円）
  const main = page.locator('section', { has: page.getByRole('heading', { name: 'メインイベント' }) });
  await expect(main.getByText('₩2,000,000（約22万円）')).toBeVisible();

  const report = page.getByRole('link', { name: '情報の誤りを報告' });
  const href = (await report.getAttribute('href')) ?? '';
  expect(href.startsWith('https://forms.example.net/report?usp=pp_url&')).toBe(true);
  const params = new URL(href).searchParams;
  expect(params.get('entry.111')).toBe('Test Asia Open 2027');
  expect(params.get('entry.222')).toBe('https://poker.example.com/series/test-asia-open-2027');
});

test('リンクにしない公式サイトは、理由だけを出す', async ({ page }) => {
  await open(page, '/series/test-euro-series-2027');
  // 外部リンクは「情報の誤りを報告」（フォーム）だけで、公式サイトへのリンクは無い
  await expect(page.locator('main a[href*="tour.example.org"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '公式サイト' })).toHaveCount(0);
  expect(await page.locator('main a[href^="http"]').evaluateAll((links) => links.map((a) => new URL(a.getAttribute('href')!).host))).toEqual([
    'forms.example.net',
  ]);
  await expect(page.getByTestId('series-notice')).toContainText('テスト用の理由でリンクを載せていません');
  await expect(page.getByTestId('series-notice')).not.toContainText('まだ十分に確認できていません');
});

test('スケジュールをページ内で絞り込める', async ({ page }) => {
  await open(page, '/series/test-asia-open-2027');
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'スケジュール' }) });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('astro-island[ssr]')).toHaveCount(0);
  await expect(page.getByTestId('schedule-count')).toHaveText('4件のイベント（全4件）');
  await section.getByRole('button', { name: 'PLO（4〜6枚）' }).click();
  await expect(page.getByTestId('schedule-count')).toHaveText(
    '1件のイベント（全4件）。ほかに、条件を判定できないイベントが1件あります',
  );
  // パソコンは表、スマホはカードで出す（どちらか一方だけが見える）
  await expect(section.getByText('PLO Championship').filter({ visible: true })).toHaveCount(1);
});

test('詳細ページの★はトップと共有する', async ({ page }) => {
  await open(page, '/series/test-taipei-cup-2027');
  await page.getByRole('button', { name: 'お気に入りに追加' }).click();
  await expect(page.getByRole('button', { name: 'お気に入りに追加済み' })).toHaveAttribute('aria-pressed', 'true');
  await open(page, '/?fav=1');
  await expect(page.locator('[data-testid="results"] [data-series-id]')).toHaveCount(1);
  await expect(page.locator('[data-testid="results"] [data-series-id="test-taipei-cup-2027"]')).toBeVisible();
});
