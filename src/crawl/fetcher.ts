// 公式サイトの取得（SPEC.md 7章の取得ルール）
// - robots.txt に従う。読めないサイト（5xx・接続できない）は取りに行かない
// - 同じドメインへのアクセスは1秒に1回まで（robots.txt に Crawl-delay があれば、その間隔）
// - User-Agent に連絡先（このサイトの /about）を入れる
// - 失敗（404・タイムアウトなど）は3回まで再試行する。ボット確認の画面と禁止ドメインへの転送は、再試行せずにあきらめる
import robotsParser from 'robots-parser';
import { hostnameOf, isBlockedUrl } from '../lib/domains.ts';

export type DocumentKind = 'html' | 'pdf' | 'image' | 'other';

export interface FetchedDocument {
  /** 取りに行った URL */
  url: string;
  /** 転送をたどった後の URL */
  finalUrl: string;
  contentType: string;
  kind: DocumentKind;
  bytes: Uint8Array;
}

export class FetchError extends Error {
  readonly url: string;
  readonly retryable: boolean;
  constructor(message: string, url: string, retryable: boolean) {
    super(message);
    this.name = 'FetchError';
    this.url = url;
    this.retryable = retryable;
  }
}

export interface FetcherOptions {
  userAgent: string;
  blockedDomains: readonly string[];
  /** 同じドメインへの最小間隔（ミリ秒） */
  minIntervalMs?: number;
  /** 再試行の回数（最初の1回を含まない） */
  retries?: number;
  /** 再試行の前に待つ時間（ミリ秒）。足りない分は最後の値を使う */
  backoffMs?: readonly number[];
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** robots.txt の User-agent 行と照らし合わせる名前（User-Agent 文字列の先頭の製品名） */
function productToken(userAgent: string): string {
  return userAgent.split(/[\s/]/)[0] ?? userAgent;
}

const TWO_LEVEL_SUFFIX = /^(?:co|com|net|org|ac|gov|edu|or|ne|go)$/;

/** 間隔を空ける単位のドメイン（www.example.com と cdn.example.com は同じ example.com として数える） */
export function rateLimitKey(url: string): string {
  const host = hostnameOf(url) ?? url;
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const take = labels.at(-1)!.length === 2 && TWO_LEVEL_SUFFIX.test(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-take).join('.');
}

function kindOf(contentType: string, url: string): DocumentKind {
  if (contentType.includes('pdf') || (contentType === 'application/octet-stream' && /\.pdf$/i.test(new URL(url).pathname))) return 'pdf';
  if (contentType.includes('html') || contentType.includes('xml')) return 'html';
  if (contentType.startsWith('image/')) return 'image';
  return 'other';
}

/** Cloudflare などのボット確認の画面か */
export function isBotChallenge(status: number, headers: Headers, bodyHead: string): boolean {
  if (headers.get('cf-mitigated') === 'challenge') return true;
  if (status !== 403 && status !== 503 && status !== 429) return false;
  return /Just a moment\.\.\.|challenge-platform|cf-chl-|Attention Required!|captcha/i.test(bodyHead);
}

interface RobotsRules {
  isAllowed(url: string, ua?: string): boolean | undefined;
  getCrawlDelay(ua?: string): number | undefined;
}

type RobotsEntry = { ok: true; rules: RobotsRules } | { ok: false; reason: string };

export class Fetcher {
  private readonly opts: Required<Omit<FetcherOptions, 'fetchImpl' | 'sleep' | 'now'>>;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly lastRequestAt = new Map<string, number>();
  private readonly crawlDelayMs = new Map<string, number>();
  private readonly robots = new Map<string, Promise<RobotsEntry>>();
  /** この実行で送ったリクエストの数（robots.txt と転送を含む） */
  requestCount = 0;

  constructor(options: FetcherOptions) {
    this.opts = {
      userAgent: options.userAgent,
      blockedDomains: options.blockedDomains,
      minIntervalMs: options.minIntervalMs ?? 1000,
      retries: options.retries ?? 3,
      backoffMs: options.backoffMs ?? [2000, 4000, 8000],
      timeoutMs: options.timeoutMs ?? 30_000,
      maxBytes: options.maxBytes ?? 20 * 1024 * 1024,
      maxRedirects: options.maxRedirects ?? 5,
    };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? Date.now;
  }

  get userAgent(): string {
    return this.opts.userAgent;
  }

  /** 同じドメインへの前回のアクセスから間隔が空くまで待つ。ブラウザで描画するときにも使う */
  async waitTurn(url: string): Promise<void> {
    const key = rateLimitKey(url);
    const interval = Math.max(this.opts.minIntervalMs, this.crawlDelayMs.get(key) ?? 0);
    const last = this.lastRequestAt.get(key);
    if (last !== undefined) {
      const wait = last + interval - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestAt.set(key, this.now());
    this.requestCount++;
  }

  /** URL を取得する。失敗したら FetchError を投げる */
  async fetch(url: string): Promise<FetchedDocument> {
    let lastError: FetchError | null = null;
    for (let attempt = 0; attempt <= this.opts.retries; attempt++) {
      if (attempt > 0) {
        const backoff = this.opts.backoffMs[Math.min(attempt - 1, this.opts.backoffMs.length - 1)] ?? 0;
        await this.sleep(backoff);
      }
      try {
        return await this.fetchOnce(url);
      } catch (error) {
        lastError = error instanceof FetchError ? error : new FetchError(errorMessage(error), url, true);
        if (!lastError.retryable) break;
      }
    }
    throw lastError ?? new FetchError('取得に失敗しました', url, false);
  }

  /** robots.txt で取得が許されているか。許されていなければ理由を返す */
  async robotsBlockReason(url: string): Promise<string | null> {
    const origin = new URL(url).origin;
    let entry = this.robots.get(origin);
    if (!entry) {
      entry = this.loadRobots(origin);
      this.robots.set(origin, entry);
    }
    const robots = await entry;
    if (!robots.ok) return robots.reason;
    const ua = productToken(this.opts.userAgent);
    const delay = robots.rules.getCrawlDelay(ua);
    if (delay !== undefined && delay > 0) this.crawlDelayMs.set(rateLimitKey(url), Math.min(delay, 60) * 1000);
    return robots.rules.isAllowed(url, ua) === false ? `robots.txt で禁止されています: ${url}` : null;
  }

  private async loadRobots(origin: string): Promise<RobotsEntry> {
    const robotsUrl = `${origin}/robots.txt`;
    try {
      const res = await this.request(robotsUrl, { checkRobots: false });
      if (res.status >= 200 && res.status < 300) {
        const text = new TextDecoder().decode(res.bytes);
        return { ok: true, rules: robotsParser(robotsUrl, text) };
      }
      // 4xx（404 を含む）は「制限なし」として扱う（RFC 9309）
      if (res.status >= 400 && res.status < 500) return { ok: true, rules: robotsParser(robotsUrl, '') };
      return { ok: false, reason: `robots.txt を読めませんでした（HTTP ${res.status}）: ${robotsUrl}` };
    } catch (error) {
      return { ok: false, reason: `robots.txt を読めませんでした（${errorMessage(error)}）: ${robotsUrl}` };
    }
  }

  private async fetchOnce(url: string): Promise<FetchedDocument> {
    const res = await this.request(url, { checkRobots: true });
    if (res.challenge) throw new FetchError(`ボット確認の画面が出たため取得しません（HTTP ${res.status}）: ${res.finalUrl}`, url, false);
    if (res.status < 200 || res.status >= 300) {
      throw new FetchError(`HTTP ${res.status}: ${res.finalUrl}`, url, res.status !== 401 && res.status !== 403);
    }
    return { url, finalUrl: res.finalUrl, contentType: res.contentType, kind: kindOf(res.contentType, res.finalUrl), bytes: res.bytes };
  }

  /** 転送を自分でたどる（転送先ごとに禁止ドメインと robots.txt を確かめるため） */
  private async request(
    url: string,
    { checkRobots }: { checkRobots: boolean },
  ): Promise<{ status: number; finalUrl: string; contentType: string; bytes: Uint8Array; challenge: boolean }> {
    let current = url;
    for (let hop = 0; hop <= this.opts.maxRedirects; hop++) {
      const parsed = safeUrl(current);
      if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
        throw new FetchError(`http(s) の URL ではありません: ${current}`, url, false);
      }
      if (isBlockedUrl(current, this.opts.blockedDomains)) {
        throw new FetchError(
          hop === 0 ? `禁止ドメインの URL は取得しません: ${current}` : `禁止ドメインへ転送されたため取得しません: ${current}`,
          url,
          false,
        );
      }
      if (checkRobots) {
        const reason = await this.robotsBlockReason(current);
        if (reason) throw new FetchError(reason, url, false);
      }
      await this.waitTurn(current);
      let res: Response;
      try {
        res = await this.fetchImpl(current, {
          redirect: 'manual',
          headers: {
            'User-Agent': this.opts.userAgent,
            Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en',
          },
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
      } catch (error) {
        throw new FetchError(`接続できませんでした（${errorMessage(error)}）: ${current}`, url, true);
      }
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        current = new URL(location, current).toString();
        continue;
      }
      const bytes = await readLimited(res, this.opts.maxBytes, url);
      const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const head = new TextDecoder().decode(bytes.subarray(0, 4000));
      return { status: res.status, finalUrl: current, contentType, bytes, challenge: isBotChallenge(res.status, res.headers, head) };
    }
    throw new FetchError(`転送が多すぎます（${this.opts.maxRedirects}回まで）: ${url}`, url, false);
  }
}

async function readLimited(res: Response, maxBytes: number, url: string): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchError(`大きすぎるため取得しません（${Math.round(maxBytes / 1024 / 1024)}MB まで）: ${url}`, url, false);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function safeUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${error.message}: ${cause.message}` : error.message;
  }
  return String(error);
}
