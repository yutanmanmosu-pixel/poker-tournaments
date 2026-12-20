// 為替レートの毎日の更新（SPEC.md 11章 フェーズ2「為替APIが落ちても、直前のレートで表示が続く」）
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decideFxUpdate,
  fetchJsonWithRetry,
  runFxUpdate,
  summaryMarkdown,
  toJpyRates,
  type RunResult,
} from '../../src/lib/fx-update.ts';
import { fxRatesSchema, type FxRates } from '../../src/lib/schema.ts';

const frankfurter = (date: string, rates: Record<string, number>) => ({ amount: 1, base: 'EUR', date, rates });
const BODY = frankfurter('2026-12-18', { GBP: 0.83647, JPY: 172.87, KRW: 1439.7, USD: 1.0704 });
const PREV: FxRates = { date: '2026-12-17', provider: 'frankfurter', jpyPerUnit: { EUR: 172, GBP: 206, KRW: 0.12, USD: 160 } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noSleep = async () => {};

describe('toJpyRates（Frankfurter の応答を「1通貨あたりの円」に直す）', () => {
  it('EUR 基準のレートを円に直し、通貨順に並べる', () => {
    const fx = toJpyRates(BODY);
    expect(fx.date).toBe('2026-12-18');
    expect(fx.provider).toBe('frankfurter');
    expect(Object.keys(fx.jpyPerUnit)).toEqual(['EUR', 'GBP', 'KRW', 'USD']);
    expect(fx.jpyPerUnit.EUR).toBe(172.87);
    expect(fx.jpyPerUnit.USD).toBeCloseTo(172.87 / 1.0704, 3);
    expect(fx.jpyPerUnit.KRW).toBeCloseTo(172.87 / 1439.7, 6);
  });

  it('おかしな応答は受け付けない', () => {
    expect(() => toJpyRates(null)).toThrow('JSON');
    expect(() => toJpyRates({ ...BODY, base: 'USD' })).toThrow('EUR');
    expect(() => toJpyRates({ ...BODY, date: '2026-13-01' })).toThrow('基準日');
    expect(() => toJpyRates(frankfurter('2026-12-18', { USD: 1.07 }))).toThrow('JPY');
    expect(() => toJpyRates(frankfurter('2026-12-18', { JPY: 172.87, USD: 0 }))).toThrow('USD');
    expect(() => toJpyRates({ ...BODY, rates: { JPY: 172.87, USD: 'x' } })).toThrow('USD');
    expect(() => toJpyRates({ ...BODY, rates: { JPY: 172.87, usd: 1.07 } })).toThrow('通貨コード');
  });
});

describe('decideFxUpdate（反映するかどうか）', () => {
  const next = toJpyRates(BODY);
  const today = '2026-12-20';

  it('基準日が新しく、変化が小さければ反映する', () => {
    const d = decideFxUpdate(PREV, next, { today });
    expect(d.status).toBe('updated');
    if (d.status !== 'updated') return;
    expect(d.accepted).toEqual([]);
    expect(d.changes.map((c) => c.currency)).toEqual(['EUR', 'GBP', 'KRW', 'USD']);
  });

  it('初めて作るときは比べずに反映する', () => {
    expect(decideFxUpdate(null, next, { today }).status).toBe('updated');
  });

  it('基準日が同じか古ければ何もしない（土日・祝日は欧州中央銀行の発表がない）', () => {
    const same = decideFxUpdate(next, next, { today });
    expect(same).toEqual({ status: 'unchanged', reason: '新しいレートはまだありません（2026-12-18 のまま）' });
    const older = decideFxUpdate(next, { ...PREV }, { today });
    expect(older.status).toBe('unchanged');
  });

  it('基準日が今日より先なら受け付けない', () => {
    expect(() => decideFxUpdate(PREV, next, { today: '2026-12-17' })).toThrow('今日');
  });

  it('前回から20%を超えて変わった通貨や、なくなった通貨があれば反映を止める', () => {
    const jump = toJpyRates(frankfurter('2026-12-18', { GBP: 0.83647, JPY: 172.87, KRW: 1439.7, USD: 0.8 }));
    const held = decideFxUpdate(PREV, jump, { today });
    expect(held.status).toBe('held');
    if (held.status !== 'held') return;
    expect(held.reasons).toEqual(['USD が前回から+35.1%変わりました（1 USD = 160円 → 216.088円）']);

    const missing = toJpyRates(frankfurter('2026-12-18', { GBP: 0.83647, JPY: 172.87, USD: 1.0704 }));
    const held2 = decideFxUpdate(PREV, missing, { today });
    expect(held2.status === 'held' && held2.reasons).toEqual(['KRW のレートがなくなりました']);
  });

  it('人が確認したあとなら、大きな変化もそのまま反映する', () => {
    const jump = toJpyRates(frankfurter('2026-12-18', { GBP: 0.83647, JPY: 172.87, KRW: 1439.7, USD: 0.8 }));
    const d = decideFxUpdate(PREV, jump, { today, acceptLargeChange: true });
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
    const body = await fetchJsonWithRetry('https://example.com/latest', {
      fetchImpl,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(body).toEqual(BODY);
    expect(waits).toEqual([2000, 4000]);
  });

  it('やり直しても取れなければ、理由を付けて失敗する', async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, json({}, 503))) as unknown as typeof fetch;
    await expect(fetchJsonWithRetry('https://example.com/latest', { fetchImpl, sleep: noSleep })).rejects.toThrow(
      '為替レートを取得できませんでした（https://example.com/latest）: HTTP 503',
    );
    expect(calls).toBe(3);
  });

  it('404 などは何度やっても同じなので、すぐにあきらめる', async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, json({}, 404))) as unknown as typeof fetch;
    await expect(fetchJsonWithRetry('https://example.com/latest', { fetchImpl, sleep: noSleep })).rejects.toThrow('HTTP 404');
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
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('為替 API が落ちていたら fx.json を書き換えず、直前のレートを残す', async () => {
    const { file, before } = setup();
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const result = await runFxUpdate({ file, today: '2026-12-20', fetchImpl, sleep: noSleep });
    expect(result).toMatchObject({ status: 'error', previousDate: '2026-12-17' });
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(summaryMarkdown(result)).toContain('サイトは直前のレート（2026-12-17時点）のまま表示を続けます');
  });

  it('おかしな応答のときも書き換えない', async () => {
    const { file, before } = setup();
    const fetchImpl = (async () => json({ base: 'EUR', date: '2026-12-18', rates: {} })) as unknown as typeof fetch;
    const result = await runFxUpdate({ file, today: '2026-12-20', fetchImpl, sleep: noSleep });
    expect(result.status).toBe('error');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('大きな変化があったときも書き換えず、確認の頼み方を添える', async () => {
    const { file, before } = setup();
    const jump = frankfurter('2026-12-18', { GBP: 0.83647, JPY: 172.87, KRW: 1439.7, USD: 0.8 });
    const fetchImpl = (async () => json(jump)) as unknown as typeof fetch;
    const result = await runFxUpdate({ file, today: '2026-12-20', fetchImpl, sleep: noSleep });
    expect(result.status).toBe('held');
    expect(readFileSync(file, 'utf8')).toBe(before);
    const text = summaryMarkdown(result);
    expect(text).toContain('為替レートの大きな変化を確認してください（2026-12-18）');
    expect(text).toContain('Run workflow');
  });

  it('問題がなければ新しいレートで書き換える', async () => {
    const { file } = setup();
    const fetchImpl = (async () => json(BODY)) as unknown as typeof fetch;
    const result: RunResult = await runFxUpdate({ file, today: '2026-12-20', fetchImpl, sleep: noSleep });
    expect(result.status).toBe('updated');
    const written = fxRatesSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    expect(written.date).toBe('2026-12-18');
    expect(summaryMarkdown(result)).toContain('為替レートを更新しました（2026-12-17 → 2026-12-18、4通貨）');
  });
});
