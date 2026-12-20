// トップ「大会を探す」。架空データ（tests/fixtures/data）、今日は 2027-03-10（日本時間）
import { expect, test } from '@playwright/test';
import { closeFilters, expectIds, openFilters, openTop } from './helpers.ts';

test('条件なしでは終了した大会を除き、開催日順に出す', async ({ page }) => {
  await openTop(page);
  await expect(page.getByTestId('result-count')).toHaveText('6件の大会');
  await expectIds(page, [
    'test-cancelled-cup-2027',
    'test-asia-open-2027',
    'test-euro-series-2027',
    'test-taipei-cup-2027',
    'test-vegas-classic-2027',
    'test-island-festival-2027',
  ]);
});

test('地域とバイインを組み合わせて絞り、条件を URL に残す', async ({ page }) => {
  await openTop(page);
  await openFilters(page);
  await page.getByRole('button', { name: 'アジア', exact: true }).click();
  await page.getByRole('button', { name: '10〜30万円' }).click();
  await closeFilters(page);
  await expect(page.getByTestId('result-count')).toHaveText('1件の大会');
  await expectIds(page, ['test-asia-open-2027']);
  // 台湾ドルは円に換算できないので「判定できない」に回る
  await expect(page.getByTestId('undetermined-count')).toContainText('判定できない大会が1件');
  await expect(page).toHaveURL(/\?region=asia&bmin=100000&bmax=300000$/);
  // カードには条件に合うイベントだけを出す
  const card = page.getByTestId('results').getByTestId('series-card');
  await expect(card).toContainText('条件に合うイベント');
  await expect(card).toContainText('PLO Championship');
  await expect(card).not.toContainText('High Roller');
});

test('URL の条件を読み込む（ゲームが未発表の大会は判定できない）', async ({ page }) => {
  await openTop(page, '/?game=MIXED');
  await expectIds(page, ['test-euro-series-2027']);
  await expect(page.getByTestId('undetermined-count')).toContainText('判定できない大会が3件');
  await openFilters(page);
  await expect(page.getByRole('button', { name: 'ミックス' })).toHaveAttribute('aria-pressed', 'true');
});

test('0件のときは条件をゆるめる候補を件数つきで出す', async ({ page }) => {
  await openTop(page, '/?region=north_america&bmax=30000');
  await expect(page.getByTestId('no-results')).toBeVisible();
  await page.getByRole('button', { name: 'バイインの上限を10万円未満に上げる（1件）' }).click();
  await expectIds(page, ['test-vegas-classic-2027']);
  await expect(page).toHaveURL(/bmax=100000/);
});

test('キーワードで探す（日本語の都市名）', async ({ page }) => {
  await openTop(page);
  await openFilters(page);
  await page.getByRole('searchbox').fill('ソウル');
  await closeFilters(page);
  await expectIds(page, ['test-asia-open-2027']);
});

test('★を付けると★のみで絞れ、再読み込みしても残る', async ({ page }) => {
  await openTop(page);
  const star = page.getByRole('button', { name: 'Test Vegas Classic 2027 をお気に入りに追加' });
  await star.click();
  await expect(page.getByRole('button', { name: 'Test Vegas Classic 2027 をお気に入りから外す' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await openFilters(page);
  await page.getByLabel('★のみ表示').check();
  await closeFilters(page);
  await expectIds(page, ['test-vegas-classic-2027']);
  await page.reload();
  await expect(page.getByTestId('search-app')).toHaveAttribute('data-ready', '1');
  await expectIds(page, ['test-vegas-classic-2027']);
});

test('状態のバッジは閲覧時の日付で出す', async ({ page }) => {
  await openTop(page);
  const card = (id: string) => page.locator(`[data-testid="results"] [data-series-id="${id}"]`);
  await expect(card('test-asia-open-2027').locator('[data-badge]')).toHaveText(['スケジュール公開', 'まもなく', 'NEW']);
  await expect(card('test-euro-series-2027').locator('[data-badge]')).toHaveText(['スケジュール未発表', '更新']);
  await expect(card('test-cancelled-cup-2027').locator('[data-badge]')).toHaveText(['中止']);
  await expect(card('test-vegas-classic-2027').locator('[data-badge]')).toHaveText(['スケジュール未発表']);
});

test('カレンダーへは地域・バイイン・★の条件だけを引き継ぐ', async ({ page }) => {
  await openTop(page, '/?region=asia&bmin=100000&bmax=300000&game=NLH');
  await page.getByRole('link', { name: /カレンダーで見る/ }).click();
  await expect(page).toHaveURL(/\/calendar\?region=asia&bmin=100000&bmax=300000$/);
});
