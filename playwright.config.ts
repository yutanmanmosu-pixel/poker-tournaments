// E2E テスト。架空のデータ（tests/fixtures）で別のフォルダ（dist-e2e）にビルドし、そのプレビューを開く。
// ブラウザは既定でパソコンに入っている Microsoft Edge を使う（PW_CHANNEL で変えられる。chromium なら Playwright 同梱のもの）
import { defineConfig } from '@playwright/test';

const PORT = 4330;
const channel = process.env.PW_CHANNEL === 'chromium' ? undefined : process.env.PW_CHANNEL || 'msedge';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    // --ignore-lock: 手元で npm run preview を動かしていても、別のサーバーとして並べて起動する
    command: `npx astro build && node scripts/check-links.ts dist-e2e && npx astro preview --port ${PORT} --ignore-lock`,
    url: `http://localhost:${PORT}`,
    // 毎回架空データでビルドし直す（前回のサーバーを使い回すと古い内容を検査してしまう）
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      POKER_DATA_DIR: 'tests/fixtures/data',
      POKER_CONFIG_ROOT: 'tests/fixtures',
      OUT_DIR: 'dist-e2e',
    },
  },
});
