// 為替レートの毎日の更新（SPEC.md 11章 フェーズ2「為替APIが落ちても、直前のレートで表示が続く」）
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FRANKFURTER_RATES_URL,
  decideFxUpdate,
  fetchJsonWithRetry,
  runFxUpdate,
  summaryMarkdown,
  toJpyRates,
  type RunResult,
} from '../../src/lib/fx-update.ts';
import { fxRatesSchema, type FxRates } from '../../src/lib/schema.ts';

// Frankfurter v2 の応答の1行（rate は1円あたりの外貨）
const row = (quote: string, rate: unknown, date = '2026-12-18', base: unknown = 'JPY') => ({ date, base, quote, rate });
const CURRENCIES = ['EUR', 'KRW', 'TWD', 'USD'];
const BODY = [row('EUR', 0.0057773), row('KRW', 8.3202), row('TWD', 0.20483), row('USD', 0.006187), row('ZAR', 0.11)];
const EXPECTED = { EUR: 173.091, KRW: 0.120189, TWD: 4.8821, USD: 161.629 };
// 前回は GBP も持っていたが、今はデータに出てこない（なくなっても確認に回さない）
const PREV: FxRates = { date: '2026-12-17', provider: 'frankfurter', jpyPerUnit: { EUR: 172, GBP: 206, KRW: 0.12, TWD: 4.9, USD: 160 } };
const TODAY = '2026-12-20';
const OPTS = { currencies: CURRENCIES, today: TODAY };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noSleep = async () => {};
const replace = (quote: string, rate: unknown) => BODY.map((r) => (r.quote === quote ? row(quote, rate) : r));
const without = (quote: string) => BODY.filter((r) => r.quote !== quote);

describe('toJpyRates（Frankfurter v2 の応答を「1通貨あたりの円」に直す）', () => {
  it('使う通貨だけを円に直し、通貨順に並べる', () => {
    expect(toJpyRates(BODY, OPTS)).toEqual({ date: '2026-12-18', provider: 'frankfurter', jpyPerUnit: EXPECTED });
  });

  it('使わない通貨の行は、値がおかしくても見ない', () => {
    const fx = toJpyRates([...BODY, row('XAG', -1), row('XAU', 'x', 'bad-date', 'USD'), { note: '形の違う行' }], OPTS);
    expect(fx.jpyPerUnit).toEqual(EXPECTED);
  });

  it('応答に無かった通貨は結果に入れない（反映するかは別に決める）', () => {
    expect(Object.keys(toJpyRates(without('TWD'), OPTS).jpyPerUnit)).toEqual(['EUR', 'KRW', 'USD']);
  });

  it('基準日は使う通貨のうちいちばん新しい日。1日先は今日として扱い、それより先は受け付けない', () => {
    const newer = BODY.map((r) => (r.quote === 'EUR' ? { ...r, date: '2026-12-19' } : r));
    expect(toJpyRates(newer, OPTS).date).toBe('2026-12-19');
    const tomorrow = BODY.map((r) => (r.quote === 'KRW' ? { ...r, date: '2026-12-21' } : r));
    expect(toJpyRates(tomorrow, OPTS).date).toBe(TODAY);
    const later = BODY.map((r) => (r.quote === 'KRW' ? { ...r, date: '2026-12-22' } : r));
    expect(() => toJpyRates(later, OPTS)).toThrow('今日（2026-12-20）より先');
    // 使わない通貨の日付は見ない
    expect(toJpyRates([...BODY, row('NZD', 0.01, '2026-12-25')], OPTS).date).toBe('2026-12-18');
  });

  it('おかしな応答は受け付けない', () => {
    expect(() => toJpyRates({ base: 'EUR', rates: {} }, OPTS)).toThrow('JSON の配列');
    expect(() => toJpyRates([...BODY, null], OPTS)).toThrow('形のおかしい行');
    expect(() => toJpyRates(BODY.map((r) => (r.quote === 'USD' ? { ...r, base: 'EUR' } : r)), OPTS)).toThrow('USD の基準通貨');
    expect(() => toJpyRates(BODY.map((r) => (r.quote === 'USD' ? { ...r, date: '2026-13-01' } : r)), OPTS)).toThrow('USD の基準日');
    expect(() => toJpyRates(replace('USD', 0), OPTS)).toThrow('USD のレートがおかしい');
    expect(() => toJpyRates(replace('USD', 'x'), OPTS)).toThrow('USD のレートがおかしい');
    expect(() => toJpyRates([...BODY, row('USD', 0.006)], OPTS)).toThrow('USD のレートが2回');
    expect(() => toJpyRates([row('ZAR', 0.11)], OPTS)).toThrow('1件もありません');
  });
});

describe('decideFxUpdate（反映するかどうか）', () => {
  const next = toJpyRates(BODY, OPTS);
  const decide = (prev: FxRates | null, rates: FxRates, accept = false) =>
    decideFxUpdate(prev, rates, { currencies: CURRENCIES, acceptLargeChange: accept });

  it('基準日が新しく、変化が小さければ反映する。データに出てこなくなった通貨は比べない', () => {
    const d = decide(PREV, next);
    expect(d.status).toBe('updated');
    if (d.status !== 'updated') return;
    expect(d.accepted).toEqual([]);
    expect(d.changes.map((c) => c.currency)).toEqual(CURRENCIES);
  });

  it('初めて作るときは比べずに反映する', () => {
    expect(decide(null, next).status).toBe('updated');
  });

  it('基準日が同じか古ければ何もしない', () => {
    expect(decide(next, next)).toEqual({ status: 'unchanged', reason: '新しいレートはまだありません（2026-12-18 のまま）' });
    expect(decide(next, { ...PREV }).status).toBe('unchanged');
  });

  it('前回から20%を超えて変わった通貨があれば反映を止める', () => {
    const held = decide(PREV, toJpyRates(replace('USD', 0.005), OPTS));
    expect(held.status === 'held' && held.reasons).toEqual(['USD が前回から+25.0%変わりました（1 USD = 160円 → 200円）']);
  });

  it('使う通貨のレートが取れなかったときも反映を止める', () => {
    const held = decide(PREV, toJpyRates(without('TWD'), OPTS));
    expect(held.status === 'held' && held.reasons).toEqual(['TWD のレートを取得できませんでした']);
  });

  it('人が確認したあとなら、そのまま反映する', () => {
    const d = decide(PREV, toJpyRates(replace('USD', 0.005), OPTS), true);
    expect(d.status).toBe('updated');
    expect(d.status === 'updated' && d.accepted).toHaveLength(1);
  });
});

describe('fetchJsonWithRetry（取得のやり直し）', () => {
  it('通信エラーや 5xx は間をあけてやり直す', async () => {
    const replies: Array<() => Promise<Response>> = [
      async () => json({}, 503),
      async () => {
        throw new TypeError('fetch failed');
      },
      async () => json(BODY),
    ];
    const waits: number[] = [];
    const fetchImpl = (async () => replies.shift()!()) as unknown as typeof fetch;
    const body = await fetchJsonWithRetry('https://example.com/rates', {
      fetchImpl,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(body).toEqual(BODY);
    expect(waits).toEqual([2000, 4000]);
  });

  it('やり直しても取れなければ、理由を付けて失敗する', async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, json({}, 503))) as unknown as typeof fetch;
    await expect(fetchJsonWithRetry('https://example.com/rates', { fetchImpl, sleep: noSleep })).rejects.toThrow(
      '為替レートを取得できませんでした（https://example.com/rates）: HTTP 503',
    );
    expect(calls).toBe(3);
  });

  it('422 などは何度やっても同じなので、すぐにあきらめる', async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, json({ status: 422 }, 422))) as unknown as typeof fetch;
    await expect(fetchJsonWithRetry('https://example.com/rates', { fetchImpl, sleep: noSleep })).rejects.toThrow('HTTP 422');
    expect(calls).toBe(1);
  });
});

describe('runFxUpdate（fx.json の書き換え）', () => {
  let dir = '';
  const setup = () => {
    dir = mkdtempSync(join(tmpdir(), 'fx-update-'));
    const file = join(dir, 'fx.json');
    writeFileSync(file, `${JSON.stringify(PREV, null, 2)}\n`);
    return { file, before: readFileSync(file, 'utf8') };
  };
  const run = (file: string, fetchImpl: typeof fetch, currencies = CURRENCIES) =>
    runFxUpdate({ file, currencies, today: TODAY, fetchImpl, sleep: noSleep });
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('為替 API が落ちていたら fx.json を書き換えず、直前のレートを残す', async () => {
    const { file, before } = setup();
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const result = await run(file, fetchImpl);
    expect(result).toMatchObject({ status: 'error', previousDate: '2026-12-17' });
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(summaryMarkdown(result)).toContain('サイトは直前のレート（2026-12-17時点）のまま表示を続けます');
  });

  it('おかしな応答のときも書き換えない', async () => {
    const { file, before } = setup();
    const result = await run(file, (async () => json({ base: 'EUR', rates: {} })) as unknown as typeof fetch);
    expect(result.status).toBe('error');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('確認が必要な変化があったときも書き換えず、確認の頼み方を添える', async () => {
    const { file, before } = setup();
    const result = await run(file, (async () => json(replace('USD', 0.005))) as unknown as typeof fetch);
    expect(result.status).toBe('held');
    expect(readFileSync(file, 'utf8')).toBe(before);
    const text = summaryMarkdown(result);
    expect(text).toContain('為替レートの大きな変化を確認してください（2026-12-18）');
    expect(text).toContain('Run workflow');
  });

  it('問題がなければ、全通貨を取って使う通貨だけで書き換える', async () => {
    const { file } = setup();
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => (urls.push(url), json(BODY))) as unknown as typeof fetch;
    const result: RunResult = await run(file, fetchImpl);
    expect(result.status).toBe('updated');
    expect(urls).toEqual([FRANKFURTER_RATES_URL]);
    expect(FRANKFURTER_RATES_URL).toBe('https://api.frankfurter.dev/v2/rates?base=JPY');
    const written = fxRatesSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    expect(written).toEqual({ date: '2026-12-18', provider: 'frankfurter', jpyPerUnit: EXPECTED });
    expect(summaryMarkdown(result)).toContain('為替レートを更新しました（2026-12-17 → 2026-12-18、4通貨）');
  });

  it('外貨が1つも無ければ取りに行かない', async () => {
    const { file, before } = setup();
    let calls = 0;
    const result = await run(file, (async () => (calls++, json(BODY))) as unknown as typeof fetch, []);
    expect(result.status).toBe('error');
    expect(calls).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
});
