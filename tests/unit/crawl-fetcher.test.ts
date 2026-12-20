// 公式サイトの取得の決まり（SPEC.md 7章）: robots.txt、1秒に1回、禁止ドメインへの転送、ボット確認、再試行
import { describe, expect, it } from 'vitest';
import { Fetcher, FetchError, isBotChallenge, rateLimitKey } from '../../src/crawl/fetcher.ts';

const UA = 'poker-tournaments-crawler/1.0 (+https://poker.example.com/about)';

interface Route {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

/** URL ごとの応答を返す偽の fetch。呼ばれた順と、そのときの時刻を記録する */
function fakeSite(routes: Record<string, Route | Route[]>) {
  let clock = 0;
  const log: { url: string; at: number; ua: string | null }[] = [];
  const sleeps: number[] = [];
  const counts = new Map<string, number>();
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    log.push({ url, at: clock, ua: new Headers(init?.headers).get('user-agent') });
    const route = routes[url];
    if (route === undefined) return new Response('not found', { status: 404 });
    const n = counts.get(url) ?? 0;
    counts.set(url, n + 1);
    const r = Array.isArray(route) ? route[Math.min(n, route.length - 1)]! : route;
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? { 'content-type': 'text/html' } });
  }) as typeof fetch;
  const fetcher = new Fetcher({
    userAgent: UA,
    blockedDomains: ['blocked.example'],
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { fetcher, log, sleeps };
}

const ALLOW_ALL = { body: 'User-agent: *\nAllow: /\n', headers: { 'content-type': 'text/plain' } };

describe('Fetcher', () => {
  it('User-Agent に連絡先を入れ、HTML と PDF を見分ける', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/a': { body: '<html>a</html>', headers: { 'content-type': 'text/html; charset=utf-8' } },
      'https://www.example.com/s.pdf': { body: '%PDF-1.7', headers: { 'content-type': 'application/octet-stream' } },
    });
    expect((await fetcher.fetch('https://www.example.com/a')).kind).toBe('html');
    expect((await fetcher.fetch('https://www.example.com/s.pdf')).kind).toBe('pdf');
    expect(log.every((l) => l.ua === UA)).toBe(true);
  });

  it('同じドメイン（サブドメインを含む）へは1秒に1回まで。別のドメインは待たない', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://cdn.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.org/robots.txt': ALLOW_ALL,
      'https://www.example.com/a': { body: 'a' },
      'https://cdn.example.com/b': { body: 'b' },
      'https://www.example.org/c': { body: 'c' },
    });
    await fetcher.fetch('https://www.example.com/a');
    await fetcher.fetch('https://cdn.example.com/b');
    await fetcher.fetch('https://www.example.org/c');
    const at = (url: string) => log.find((l) => l.url === url)!.at;
    expect(at('https://www.example.com/a') - at('https://www.example.com/robots.txt')).toBeGreaterThanOrEqual(1000);
    expect(at('https://cdn.example.com/robots.txt') - at('https://www.example.com/a')).toBeGreaterThanOrEqual(1000);
    expect(at('https://www.example.org/robots.txt')).toBe(at('https://cdn.example.com/b'));
    expect(rateLimitKey('https://cdn2.example.co.uk/x')).toBe('example.co.uk');
  });

  it('robots.txt の Crawl-delay があれば、その間隔を空ける', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': { body: 'User-agent: *\nCrawl-delay: 5\n' },
      'https://www.example.com/a': { body: 'a' },
      'https://www.example.com/b': { body: 'b' },
    });
    await fetcher.fetch('https://www.example.com/a');
    await fetcher.fetch('https://www.example.com/b');
    const at = (url: string) => log.find((l) => l.url === url)!.at;
    expect(at('https://www.example.com/b') - at('https://www.example.com/a')).toBeGreaterThanOrEqual(5000);
  });

  it('robots.txt で禁止されたページは取りに行かない（再試行もしない）', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': { body: 'User-agent: *\nDisallow: /private/\n' },
      // この巡回の名前を挙げたグループがあれば、そちらだけに従う（RFC 9309）
      'https://www.example.org/robots.txt': { body: 'User-agent: *\nDisallow: /\n\nUser-agent: poker-tournaments-crawler\nDisallow: /no-crawler/\n' },
      'https://www.example.org/ok': { body: 'ok' },
    });
    for (const url of ['https://www.example.com/private/x', 'https://www.example.org/no-crawler/y']) {
      const error = await fetcher.fetch(url).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FetchError);
      expect((error as FetchError).message).toContain('robots.txt で禁止されています');
      expect((error as FetchError).retryable).toBe(false);
    }
    expect((await fetcher.fetch('https://www.example.org/ok')).finalUrl).toBe('https://www.example.org/ok');
    expect(log.map((l) => l.url)).toEqual(['https://www.example.com/robots.txt', 'https://www.example.org/robots.txt', 'https://www.example.org/ok']);
  });

  it('robots.txt が 404 なら制限なし、5xx なら取得しない（RFC 9309）', async () => {
    const { fetcher } = fakeSite({
      'https://www.example.com/a': { body: 'a' },
      'https://www.example.org/robots.txt': { status: 500 },
      'https://www.example.org/a': { body: 'a' },
    });
    expect((await fetcher.fetch('https://www.example.com/a')).finalUrl).toBe('https://www.example.com/a');
    await expect(fetcher.fetch('https://www.example.org/a')).rejects.toThrow('robots.txt を読めませんでした（HTTP 500）');
  });

  it('禁止ドメインへの転送は、その時点でやめる', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/go': { status: 301, headers: { location: 'https://www.blocked.example/exit/' } },
    });
    const error = (await fetcher.fetch('https://www.example.com/go').catch((e: unknown) => e)) as FetchError;
    expect(error.message).toContain('禁止ドメインへ転送されたため取得しません: https://www.blocked.example/exit/');
    expect(error.retryable).toBe(false);
    expect(log.some((l) => l.url.includes('blocked.example'))).toBe(false);
  });

  it('転送先のページも robots.txt を確かめてから取る', async () => {
    const { fetcher } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/old': { status: 307, headers: { location: '/new' } },
      'https://www.example.com/new': { body: 'new' },
    });
    const doc = await fetcher.fetch('https://www.example.com/old');
    expect(doc).toMatchObject({ url: 'https://www.example.com/old', finalUrl: 'https://www.example.com/new' });
  });

  it('ボット確認の画面は突破せず、再試行もしない', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/a': { status: 403, body: '<title>Just a moment...</title>' },
    });
    const error = (await fetcher.fetch('https://www.example.com/a').catch((e: unknown) => e)) as FetchError;
    expect(error.message).toContain('ボット確認の画面が出たため取得しません');
    expect(log.filter((l) => l.url === 'https://www.example.com/a')).toHaveLength(1);
    expect(isBotChallenge(200, new Headers({ 'cf-mitigated': 'challenge' }), '')).toBe(true);
    expect(isBotChallenge(200, new Headers(), 'Just a moment...')).toBe(false);
  });

  it('一時的な失敗（5xx）は3回まで、間をあけて再試行する', async () => {
    const { fetcher, sleeps } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/a': [{ status: 503 }, { status: 502 }, { body: 'ok' }],
    });
    const doc = await fetcher.fetch('https://www.example.com/a');
    expect(new TextDecoder().decode(doc.bytes)).toBe('ok');
    expect(sleeps.filter((ms) => ms >= 2000)).toEqual([2000, 4000]);
  });

  it('再試行しても失敗したら FetchError（呼ぶ側は前回のデータを残す）', async () => {
    const { fetcher, log } = fakeSite({
      'https://www.example.com/robots.txt': ALLOW_ALL,
      'https://www.example.com/gone': { status: 404 },
    });
    await expect(fetcher.fetch('https://www.example.com/gone')).rejects.toThrow('HTTP 404');
    expect(log.filter((l) => l.url === 'https://www.example.com/gone')).toHaveLength(4);
  });
});
