// JavaScript で描画するページを、ブラウザ（Playwright）で開いて HTML を取る。
// 通常の取得で本文が空のときだけ使う（SPEC.md 7章）。禁止ドメインへの通信は止める
import { isBlockedUrl } from '../lib/domains.ts';
import type { Fetcher } from './fetcher.ts';
import { FetchError } from './fetcher.ts';

export type RenderPage = (url: string) => Promise<string>;

interface BrowserLike {
  close(): Promise<void>;
}

/** ブラウザは最初に使うときに起動し、実行の終わりに close() で閉じる */
export class BrowserRenderer {
  private browser: Promise<{ browser: BrowserLike; render: (url: string) => Promise<string> }> | null = null;
  private readonly fetcher: Fetcher;
  private readonly blockedDomains: readonly string[];

  constructor(fetcher: Fetcher, blockedDomains: readonly string[]) {
    this.fetcher = fetcher;
    this.blockedDomains = blockedDomains;
  }

  readonly render: RenderPage = async (url) => {
    const reason = await this.fetcher.robotsBlockReason(url);
    if (reason) throw new FetchError(reason, url, false);
    await this.fetcher.waitTurn(url);
    this.browser ??= this.launch();
    const { render } = await this.browser;
    return render(url);
  };

  private async launch() {
    const { chromium } = await import('@playwright/test');
    // 手元では Edge、CI では同梱の Chromium（E2E テストと同じ PW_CHANNEL の決まり）
    const channel = process.env.PW_CHANNEL === 'chromium' ? undefined : process.env.PW_CHANNEL || 'msedge';
    const browser = await chromium.launch({ channel });
    const context = await browser.newContext({ userAgent: this.fetcher.userAgent, locale: 'en-US' });
    await context.route('**/*', (route) => {
      const target = route.request().url();
      if (/^https?:/.test(target) && isBlockedUrl(target, this.blockedDomains)) return route.abort();
      return route.continue();
    });
    const render = async (url: string): Promise<string> => {
      const page = await context.newPage();
      try {
        const res = await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 });
        if (res && !res.ok()) throw new FetchError(`ブラウザで開けませんでした（HTTP ${res.status()}）: ${url}`, url, false);
        if (isBlockedUrl(page.url(), this.blockedDomains)) {
          throw new FetchError(`禁止ドメインへ転送されたため取得しません: ${page.url()}`, url, false);
        }
        return await page.content();
      } finally {
        await page.close();
      }
    };
    return { browser, render };
  }

  async close(): Promise<void> {
    if (!this.browser) return;
    const { browser } = await this.browser;
    await browser.close();
    this.browser = null;
  }
}
