// AI 巡回の流れ全体（SPEC.md 5章、11章 フェーズ3の完了条件）。
// 架空のページ・架空の AI 応答で動かす（実在の大会データは使わない）
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExtractRequest, ExtractResult, Extractor } from '../../src/crawl/ai.ts';
import { DISCOVERY_NOTE, type ExtractedEvent, type ExtractedSeries, type Extraction } from '../../src/crawl/extraction.ts';
import { FetchError, type FetchedDocument } from '../../src/crawl/fetcher.ts';
import { fingerprint } from '../../src/crawl/merge.ts';
import { buildManifest } from '../../src/crawl/report.ts';
import { runCrawl, splitInHalf, writeCrawlResult, type CrawlOptions, type CrawlResult } from '../../src/crawl/run.ts';
import { loadState } from '../../src/crawl/state.ts';
import { officialDomainEntries, type CrawlConfig, type SourceEntry } from '../../src/lib/config.ts';
import { seriesSchema, type Series } from '../../src/lib/schema.ts';
import { validateSeries } from '../../src/lib/validate.ts';

const HARBOR_ID = 'test-harbor-open-2027';
const HARBOR_URL = 'https://www.example.com/harbor-open-2027';
const SCHEDULE_URL = 'https://www.example.com/schedule';
const ISLAND_URL = 'https://www.example.com/island-cup-2027';
const CALENDAR_URL = 'https://calendar.example.net';

const CONFIG: CrawlConfig = {
  extractModel: 'test-small',
  retryModel: 'test-large',
  models: {
    'test-small': { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5, effort: 'medium', refusalFallback: false },
    'test-large': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, effort: 'high', refusalFallback: false },
  },
  limits: { aiCallsPerRun: 20, webSearchesPerRun: 0, pagesPerRun: 50, monthlyCostUsd: 10 },
  windowDays: 30,
};

const SOURCES: SourceEntry[] = [
  { id: 'example-tour', name: 'Example Tour', kind: 'official', url: 'https://www.example.com', schedulePages: [SCHEDULE_URL] },
  { id: 'example-calendar', name: 'Example Calendar', kind: 'discovery', url: CALENDAR_URL },
];
const BLOCKED = ['blocked.example'];
const OFFICIAL = officialDomainEntries(SOURCES);

// 2027-01-04（月曜、日本時間）の 3:00
const MONDAY = new Date('2027-01-03T18:00:00Z');
const TUESDAY = new Date('2027-01-04T18:00:00Z');
const WEDNESDAY = new Date('2027-01-05T18:00:00Z');
const THURSDAY = new Date('2027-01-06T18:00:00Z');

function harborSeries(): Series {
  const event = (no: number, name: string, date: string, buyIn: number, kind: Series['events'][number]['kind']) => ({
    id: `${HARBOR_ID}--${no}`,
    eventNo: `#${no}`,
    name,
    eventKey: name.toLowerCase().replace(/\s+/g, '-'),
    kind,
    game: 'NLH' as const,
    formats: [],
    startDate: date,
    startTime: '12:00',
    flights: [],
    buyIn,
    fee: null,
    currency: 'KRW',
    guarantee: null,
    startingStack: null,
    levelMinutes: null,
    sourceUrl: HARBOR_URL,
  });
  return {
    id: HARBOR_ID,
    lineage: 'test-harbor-open@harborview',
    name: 'Test Harbor Open 2027',
    tour: null,
    venue: { name: 'Example Harbor Casino', city: 'Harborview', cityJa: 'ハーバービュー', country: 'KR', timezone: 'Asia/Seoul' },
    region: 'asia',
    startDate: '2027-02-10',
    endDate: '2027-02-20',
    currency: 'KRW',
    status: 'schedule_published',
    officialUrl: HARBOR_URL,
    scheduleUrl: null,
    sources: [HARBOR_URL],
    lastCheckedAt: '2026-12-01T00:00:00Z',
    lastChangedAt: '2026-12-01T00:00:00Z',
    firstSeenAt: '2026-12-01T00:00:00Z',
    confidence: 'low',
    events: [
      event(1, 'Opening Event', '2027-02-10', 500000, 'side_event'),
      event(2, 'Main Event', '2027-02-13', 3300000, 'main_event'),
      event(3, 'High Roller', '2027-02-17', 10000000, 'high_roller'),
    ],
  };
}

/** 本文が十分にある HTML ページ */
function page(title: string, body: string, links: string[] = []): string {
  const filler = 'This page lists the tournament schedule with dates, buy-ins and venues for the festival. '.repeat(4);
  return `<html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main><h1>${title}</h1><p>${body}</p><p>${filler}</p>${links
    .map((l) => `<a href="${l}">${l}</a>`)
    .join(' ')}</main><footer>footer</footer></body></html>`;
}

class FakeFetcher {
  readonly pages = new Map<string, string | Error>();
  readonly calls: string[] = [];
  async fetch(url: string): Promise<FetchedDocument> {
    this.calls.push(url);
    const p = this.pages.get(url);
    if (p === undefined) throw new FetchError(`HTTP 404: ${url}`, url, true);
    if (p instanceof Error) throw p;
    return { url, finalUrl: url, contentType: 'text/html', kind: 'html', bytes: new TextEncoder().encode(p) };
  }
}

type Handler = (request: ExtractRequest, model: string) => Extraction | { error: string; truncated?: boolean };

class FakeExtractor implements Extractor {
  readonly calls: { model: string; urls: string[]; known: string[]; note: string | undefined }[] = [];
  handler: Handler;
  constructor(handler: Handler) {
    this.handler = handler;
  }
  async extract(request: ExtractRequest, model: string): Promise<ExtractResult> {
    this.calls.push({ model, urls: request.documents.map((d) => d.url), known: request.known.map((k) => k.id), note: request.pageNote });
    const usage = { inputTokens: 1000, outputTokens: 200, costUsd: 0.001 };
    const out = this.handler(request, model);
    if ('error' in out) return { ok: false, model, error: out.error, usage, fatal: false, truncated: out.truncated };
    return { ok: true, model, data: structuredClone(out), usage };
  }
}

function exEvent(no: number | null, name: string, date: string, over: Partial<ExtractedEvent> = {}): ExtractedEvent {
  return {
    eventNo: no === null ? '' : `#${no}`,
    name,
    eventKey: '',
    kind: 'side_event',
    game: 'NLH',
    formats: [],
    startDate: date,
    startTime: '12:00',
    flights: [],
    buyIn: 500000,
    fee: null,
    currency: '',
    guarantee: null,
    startingStack: null,
    levelMinutes: null,
    online: false,
    sourceUrl: HARBOR_URL,
    ...over,
  };
}

function exHarbor(over: Partial<ExtractedSeries> = {}): ExtractedSeries {
  return {
    knownSeriesId: HARBOR_ID,
    name: 'Test Harbor Open 2027',
    officialPageUrl: '',
    scheduleUrl: '',
    startDate: '2027-02-10',
    endDate: '2027-02-20',
    venueName: 'Example Harbor Casino',
    city: 'Harborview',
    cityJa: 'ハーバービュー',
    country: 'KR',
    timezone: 'Asia/Seoul',
    currency: 'KRW',
    state: 'scheduled',
    online: false,
    events: [
      exEvent(1, 'Opening Event', '2027-02-10'),
      exEvent(2, 'Main Event', '2027-02-13', {
        kind: 'main_event',
        buyIn: 3300000,
        guarantee: 1000000000,
        flights: [
          { label: 'Day 1B', date: '2027-02-14', time: '12:00' },
          { label: 'Day 1A', date: '2027-02-13', time: '12:00' },
        ],
      }),
      exEvent(3, 'High Roller', '2027-02-17', { kind: 'high_roller', buyIn: 10000000 }),
      exEvent(4, 'Closing Turbo', '2027-02-19', { buyIn: 300000 }),
    ],
    ...over,
  };
}

let dir: string;

function writeSeries(s: Series): void {
  writeFileSync(join(dir, 'series', `${s.id}.json`), `${JSON.stringify(s, null, 2)}\n`);
}

function readSeries(id: string): Series {
  return seriesSchema.parse(JSON.parse(readFileSync(join(dir, 'series', `${id}.json`), 'utf8')));
}

function options(fetcher: FakeFetcher, extractor: Extractor | null, now: Date, over: Partial<CrawlOptions> = {}): CrawlOptions {
  return { dataDir: dir, now, config: CONFIG, sources: SOURCES, blockedDomains: BLOCKED, officialEntries: OFFICIAL, fetcher, extractor, mode: 'auto', ...over };
}

async function crawl(fetcher: FakeFetcher, extractor: Extractor | null, now: Date, over: Partial<CrawlOptions> = {}): Promise<CrawlResult> {
  const result = await runCrawl(options(fetcher, extractor, now, over));
  writeCrawlResult(dir, result, now);
  return result;
}

/** 公式ページ・一覧ページ・発見用カレンダーがそろった、いつもの状態 */
function standardSite(): FakeFetcher {
  const f = new FakeFetcher();
  f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule: Opening Event, Main Event, High Roller, Closing Turbo.'));
  f.pages.set(SCHEDULE_URL, page('Schedule', 'Upcoming festivals: Test Harbor Open 2027.'));
  f.pages.set(CALENDAR_URL, page('Calendar', 'Test Faraway Festival 2027, February 2027.'));
  return f;
}

const standardAi: Handler = (req) => {
  const url = req.documents[0]!.url;
  if (url === HARBOR_URL) return { series: [exHarbor()] };
  if (url === SCHEDULE_URL) return { series: [exHarbor({ events: [] })] };
  if (url === CALENDAR_URL) {
    return {
      series: [
        exHarbor({ knownSeriesId: '', name: 'Test Faraway Festival 2027', city: 'Faraway', venueName: 'Faraway Hall', startDate: '2027-02-01', endDate: '2027-02-07', events: [] }),
      ],
    };
  }
  return { series: [] };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crawl-test-'));
  mkdirSync(join(dir, 'series'));
  writeSeries(harborSeries());
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('runCrawl（完了条件1: 公式サイトから、登録済みのシリーズを自動で取り込める）', () => {
  it('公式ページを AI で読み、イベントを更新して公開する。名前・id・系譜・最初に見つけた日時は変えない', async () => {
    const ai = new FakeExtractor(standardAi);
    const result = await crawl(standardSite(), ai, MONDAY);

    expect(result.ok).toBe(true);
    expect(result.mode).toBe('all'); // 月曜（初回でもある）は全シリーズ
    expect(result.reviews).toEqual([]);
    expect(result.published).toEqual([{ seriesId: HARBOR_ID, kind: 'update', changes: expect.any(Array) }]);
    // 自分の公式ページ → 一覧ページ → 発見用カレンダーの順に読む
    expect(ai.calls.map((c) => c.urls[0])).toEqual([HARBOR_URL, SCHEDULE_URL, CALENDAR_URL]);
    expect(ai.calls.every((c) => c.model === 'test-small')).toBe(true);
    expect(ai.calls[0]!.known[0]).toBe(HARBOR_ID);

    const s = readSeries(HARBOR_ID);
    expect(s.events.map((e) => e.id)).toEqual([`${HARBOR_ID}--1`, `${HARBOR_ID}--2`, `${HARBOR_ID}--3`, `${HARBOR_ID}--4`]);
    const main = s.events[1]!;
    expect(main).toMatchObject({ kind: 'main_event', startDate: '2027-02-13', buyIn: 3300000, guarantee: 1000000000, currency: 'KRW' });
    expect(main.flights.map((f) => f.label)).toEqual(['Day 1A', 'Day 1B']);
    expect(s).toMatchObject({ name: 'Test Harbor Open 2027', lineage: 'test-harbor-open@harborview', firstSeenAt: '2026-12-01T00:00:00Z' });
    expect(s).toMatchObject({ lastCheckedAt: MONDAY.toISOString(), lastChangedAt: MONDAY.toISOString(), confidence: 'high', status: 'schedule_published' });
    expect(validateSeries(s, `${HARBOR_ID}.json`, { blockedDomains: BLOCKED, officialEntries: OFFICIAL, today: '2027-01-04' }).filter((i) => i.level === 'error')).toEqual([]);

    const state = loadState(dir);
    expect(state.lastSuccessAt).toBe(MONDAY.toISOString());
    expect(state.runs.at(-1)).toMatchObject({ ok: true, aiCalls: 3, updated: 1, reviews: 0 });
    expect(state.usage['2027-01']).toMatchObject({ aiCalls: 3 });
  });

  it('発見用カレンダーだけで見つかった候補は公開せず、_pending/ に置く', async () => {
    const ai = new FakeExtractor(standardAi);
    const result = await crawl(standardSite(), ai, MONDAY);
    // 発見用カレンダーにだけ、収録の対象とイベントを読まないことを添える
    expect(ai.calls.map((c) => [c.urls[0], c.note])).toEqual([
      [HARBOR_URL, undefined],
      [SCHEDULE_URL, undefined],
      [CALENDAR_URL, DISCOVERY_NOTE],
    ]);
    expect(result.pending.map((p) => p.file)).toEqual(['test-faraway-festival-2027.json']);
    expect(existsSync(join(dir, 'series', 'test-faraway-festival-2027.json'))).toBe(false);
    const pending = JSON.parse(readFileSync(join(dir, '_pending', 'test-faraway-festival-2027.json'), 'utf8'));
    expect(pending).toMatchObject({ name: 'Test Faraway Festival 2027', foundOn: [CALENDAR_URL], firstFoundAt: MONDAY.toISOString() });
  });

  it('一覧ページで見つかった新しいシリーズを登録し、そのシリーズの公式ページも同じ実行で読む', async () => {
    const f = standardSite();
    f.pages.set(SCHEDULE_URL, page('Schedule', 'Upcoming: Test Harbor Open 2027, Test Island Cup 2027.', ['/island-cup-2027']));
    f.pages.set(ISLAND_URL, page('Test Island Cup 2027', 'Island Cup schedule: Island Main Event.'));
    const island = (events: ExtractedEvent[], knownSeriesId = ''): ExtractedSeries =>
      exHarbor({
        knownSeriesId,
        name: 'Test Island Cup 2027',
        officialPageUrl: knownSeriesId ? '' : ISLAND_URL,
        startDate: '2027-03-01',
        endDate: '2027-03-08',
        venueName: 'Example Island Resort',
        city: 'Isla Prueba',
        cityJa: '',
        country: 'PH',
        timezone: 'Asia/Manila',
        currency: 'PHP',
        events,
      });
    const ai = new FakeExtractor((req, model) => {
      const url = req.documents[0]!.url;
      if (url === SCHEDULE_URL) return { series: [exHarbor({ events: [] }), island([])] };
      if (url === ISLAND_URL) {
        return { series: [island([exEvent(1, 'Island Main Event', '2027-03-05', { kind: 'main_event', buyIn: 100000, sourceUrl: ISLAND_URL })], req.known.some((k) => k.id === 'test-island-cup-2027') ? 'test-island-cup-2027' : '')] };
      }
      return standardAi(req, model);
    });
    const result = await crawl(f, ai, MONDAY);

    expect(ai.calls.map((c) => c.urls[0])).toEqual([HARBOR_URL, SCHEDULE_URL, CALENDAR_URL, ISLAND_URL]);
    expect(result.published.map((p) => `${p.seriesId}:${p.kind}`)).toEqual([`${HARBOR_ID}:update`, 'test-island-cup-2027:new', 'test-island-cup-2027:update']);
    const s = readSeries('test-island-cup-2027');
    expect(s).toMatchObject({
      lineage: 'test-island-cup@isla-prueba',
      officialUrl: ISLAND_URL,
      region: 'asia',
      currency: 'PHP',
      status: 'schedule_published',
      firstSeenAt: MONDAY.toISOString(),
    });
    expect(s.events.map((e) => e.id)).toEqual(['test-island-cup-2027--1']);
  });

  it('日本開催とオンライン開催のシリーズ、オンラインのイベントは取り込まない', async () => {
    const f = standardSite();
    f.pages.set(SCHEDULE_URL, page('Schedule', 'Upcoming festivals.', ['/tokyo', '/online']));
    const ai = new FakeExtractor((req, model) => {
      if (req.documents[0]!.url !== SCHEDULE_URL) return standardAi(req, model);
      return {
        series: [
          exHarbor({ knownSeriesId: '', name: 'Test Tokyo Festival 2027', city: 'Tokyo', country: 'JP', timezone: 'Asia/Tokyo', currency: 'JPY', officialPageUrl: '', events: [] }),
          exHarbor({ knownSeriesId: '', name: 'Test Online Series 2027', online: true, city: 'Anywhere', events: [] }),
        ],
      };
    });
    const result = await crawl(f, ai, MONDAY);
    expect(result.published.map((p) => p.seriesId)).toEqual([HARBOR_ID]);
    expect(result.pending.map((p) => p.name)).toEqual(['Test Faraway Festival 2027']);
    expect(result.notes.join('\n')).toContain('日本開催のため除外: Test Tokyo Festival 2027');
    expect(result.notes.join('\n')).toContain('オンライン開催のため除外: Test Online Series 2027');
  });
});

describe('runCrawl（完了条件2: 変化のないページでは AI を呼ばない）', () => {
  it('2回目の実行で本文が同じなら AI を呼ばず、最終確認日時だけを更新する', async () => {
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    const ai = new FakeExtractor(standardAi);
    const result = await crawl(standardSite(), ai, TUESDAY, { mode: 'all' });

    expect(ai.calls).toEqual([]);
    expect(result.stats).toMatchObject({ aiCalls: 0, unchanged: 3, checked: 1, created: 0, updated: 0 });
    const s = readSeries(HARBOR_ID);
    expect(s.lastCheckedAt).toBe(TUESDAY.toISOString());
    expect(s.lastChangedAt).toBe(MONDAY.toISOString());
  });

  it('月曜以外は、開催30日前〜開催中のシリーズだけを読む（一覧ページと発見用カレンダーは読まない）', async () => {
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    const f = standardSite();
    const result = await crawl(f, new FakeExtractor(standardAi), TUESDAY);
    expect(result.mode).toBe('window');
    expect(f.calls).toEqual([]); // 2/10 開始のシリーズは、1/5 の時点では30日より先
  });

  it('dry run（AI なし）は、取得と差分判定だけを行い、ファイルを書き換えない', async () => {
    const before = readFileSync(join(dir, 'series', `${HARBOR_ID}.json`), 'utf8');
    const result = await crawl(standardSite(), null, MONDAY);
    expect(result.dryRun).toBe(true);
    expect(result.stats.documentsFetched).toBe(3);
    expect(readFileSync(join(dir, 'series', `${HARBOR_ID}.json`), 'utf8')).toBe(before);
    expect(existsSync(join(dir, '_meta', 'state.json'))).toBe(false);
  });
});

describe('runCrawl（完了条件3: 検証に落ちた変更は公開されず、要確認 PR になる）', () => {
  /** 1回目で状態を作り、2回目は公式ページの本文を変えて、handler の応答で読ませる */
  async function changedPage(handler: Handler, now = TUESDAY) {
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === HARBOR_URL ? handler(req, model) : standardAi(req, model)));
    const result = await crawl(f, ai, now, { mode: 'all' });
    return { f, ai, result };
  }

  it('検証エラー（会期の外のイベント）は、別のモデルで1回だけ読み直し、それでも落ちたら要確認にして data/ を変えない', async () => {
    const { ai, result } = await changedPage(() => ({
      series: [exHarbor({ events: [...exHarbor().events, exEvent(5, 'Late Event', '2027-03-15')] })],
    }));
    expect(ai.calls.map((c) => c.model)).toEqual(['test-small', 'test-large']);
    expect(result.published).toEqual([]);
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews[0]!.reasons.join()).toContain('ルール4');
    expect(result.reviews[0]!.proposed.events).toHaveLength(5);
    // 1回目（月曜）の更新のあと、2回目では書き換えていない
    const after = readSeries(HARBOR_ID);
    expect(after.events).toHaveLength(4);
    expect(after.lastCheckedAt).toBe(MONDAY.toISOString());
    expect(loadState(dir).reviews[HARBOR_ID]).toMatchObject({ kind: 'update', proposedAt: TUESDAY.toISOString() });

    const manifest = buildManifest(result, '2027-01-05', null);
    expect(manifest.reviews[0]).toMatchObject({ seriesId: HARBOR_ID, branch: `crawl/review/${HARBOR_ID}` });
    expect(manifest.reviews[0]!.title).toContain('要確認: Test Harbor Open 2027');
    expect(manifest.reviews[0]!.body).toContain('ルール4');
    expect(JSON.parse(manifest.reviews[0]!.files[0]!.content).events).toHaveLength(5);
  });

  it('1回目のモデルで検証に落ちても、2回目のモデルで通れば公開する', async () => {
    const { ai, result } = await changedPage((_req, model) =>
      model === 'test-small'
        ? { series: [exHarbor({ events: [...exHarbor().events, exEvent(5, 'Late Event', '2027-03-15')] })] }
        : { series: [exHarbor({ events: [...exHarbor().events, exEvent(5, 'Late Event', '2027-02-20')] })] },
    );
    expect(ai.calls.map((c) => c.model)).toEqual(['test-small', 'test-large']);
    expect(result.reviews).toEqual([]);
    expect(readSeries(HARBOR_ID).events).toHaveLength(5);
  });

  it('会期が変わった（ルール8）は要確認。取り込まれる（main の内容が提案と同じになる）まで確認日時も更新しない', async () => {
    const moved = (): Extraction => ({ series: [exHarbor({ startDate: '2027-02-11', events: exHarbor().events.slice(1) })] });
    const { result } = await changedPage(moved);
    expect(result.reviews[0]!.reasons.join()).toContain('会期が変わりました');

    // 内容が変わらないうちは AI を呼ばず、確認日時も止めておく（PR とぶつからないように）
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    const ai = new FakeExtractor(standardAi);
    await crawl(f, ai, WEDNESDAY, { mode: 'all' });
    expect(ai.calls).toEqual([]);
    expect(readSeries(HARBOR_ID).lastCheckedAt).toBe(MONDAY.toISOString());

    // PR を取り込む（提案のファイルを main に置く）と、次の実行で確認済みに戻る
    writeSeries(result.reviews[0]!.proposed);
    const merged = await crawl(f, new FakeExtractor(standardAi), THURSDAY, { mode: 'all' });
    expect(merged.notes).toContain(`要確認 PR が取り込まれました: ${HARBOR_ID}`);
    expect(readSeries(HARBOR_ID)).toMatchObject({ startDate: '2027-02-11', lastCheckedAt: THURSDAY.toISOString() });
    expect(loadState(dir).reviews[HARBOR_ID]).toBeUndefined();
  });

  it('要確認 PR が取り込まれずに閉じられたら、今のデータのまま確認を続ける', async () => {
    await changedPage(() => ({ series: [exHarbor({ startDate: '2027-02-11', events: exHarbor().events.slice(1) })] }));
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    const result = await crawl(f, new FakeExtractor(standardAi), WEDNESDAY, {
      mode: 'all',
      closedReviews: [{ seriesId: HARBOR_ID, closedAt: '2027-01-05T01:00:00Z' }],
    });
    expect(result.notes.join()).toContain('要確認 PR が閉じられた');
    expect(readSeries(HARBOR_ID)).toMatchObject({ startDate: '2027-02-10', lastCheckedAt: WEDNESDAY.toISOString() });
  });

  it('イベント数が30%以上減ったら要確認', async () => {
    const { result } = await changedPage(() => ({ series: [exHarbor({ events: exHarbor().events.slice(0, 2) })] }));
    expect(result.reviews[0]!.reasons.join()).toContain('30%以上減りました');
    expect(readSeries(HARBOR_ID).events).toHaveLength(4);
  });

  it('読んだページにイベントが1件も無ければ、登録済みのイベントを残す（「載っていない」は「無くなった」ではない）', async () => {
    const { result } = await changedPage(() => ({ series: [exHarbor({ events: [], venueName: 'Example Harbor Casino & Resort' })] }));
    expect(result.reviews).toEqual([]);
    expect(result.published.map((p) => p.seriesId)).toEqual([HARBOR_ID]);
    expect(result.notes.join()).toContain('登録済みのイベント（4件）を残しました');
    const s = readSeries(HARBOR_ID);
    expect(s.venue.name).toBe('Example Harbor Casino & Resort');
    expect(s.events).toHaveLength(4);
    expect(s.status).toBe('schedule_published');
  });

  it('公式ページからシリーズが消えたら、データは変えずに Issue で知らせる', async () => {
    const { result } = await changedPage(() => ({ series: [] }));
    expect(result.issues.map((i) => i.title)).toEqual(['巡回: 公式ページからシリーズが見つかりません（Test Harbor Open 2027）']);
    expect(readSeries(HARBOR_ID).lastCheckedAt).toBe(MONDAY.toISOString());
  });

  it('前回の要確認と同じ提案なら、提案日時を変えない（閉じた PR と見分けるため）', async () => {
    const moved = (): Extraction => ({ series: [exHarbor({ startDate: '2027-02-11', events: exHarbor().events.slice(1) })] });
    const { result } = await changedPage(moved);
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    const again = await crawl(f, new FakeExtractor((req, model) => (req.documents[0]!.url === HARBOR_URL ? moved() : standardAi(req, model))), WEDNESDAY, {
      mode: 'all',
      force: true,
    });
    expect(again.reviews).toHaveLength(1);
    expect(loadState(dir).reviews[HARBOR_ID]).toMatchObject({ proposedAt: TUESDAY.toISOString(), hash: fingerprint(result.reviews[0]!.proposed) });
  });
});

describe('runCrawl（失敗と実行上限）', () => {
  it('取得の失敗では前回のデータのままにし、最終確認日時も変えない。3回続いたら Issue', async () => {
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    const failing = () => {
      const f = standardSite();
      f.pages.set(HARBOR_URL, new FetchError(`ボット確認の画面が出たため取得しません（HTTP 403）: ${HARBOR_URL}`, HARBOR_URL, false));
      return f;
    };
    const days = [TUESDAY, WEDNESDAY, THURSDAY];
    const results: CrawlResult[] = [];
    for (const day of days) results.push(await crawl(failing(), new FakeExtractor(standardAi), day, { mode: 'all' }));
    expect(results.map((r) => r.issues.length)).toEqual([0, 0, 1]);
    expect(results[2]!.issues[0]!.title).toBe(`巡回: 取得の失敗が続いています（${HARBOR_URL}）`);
    expect(results[2]!.issues[0]!.body).toContain('ボット確認');
    expect(readSeries(HARBOR_ID)).toMatchObject({ lastCheckedAt: MONDAY.toISOString() });
    expect(results.every((r) => r.ok)).toBe(true); // 失敗があっても、実行は最後まで続ける
  });

  it('抽出の失敗が3回続いたら Issue', async () => {
    const results: CrawlResult[] = [];
    for (const [i, day] of [MONDAY, TUESDAY, WEDNESDAY].entries()) {
      const f = standardSite();
      f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', `Version ${i}`));
      const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === HARBOR_URL ? { error: '応答が JSON ではありません' } : standardAi(req, model)));
      results.push(await crawl(f, ai, day, { mode: 'all' }));
      expect(ai.calls.filter((c) => c.urls[0] === HARBOR_URL).map((c) => c.model)).toEqual(['test-small', 'test-large']);
    }
    expect(results.map((r) => r.issues.map((x) => x.title))).toEqual([[], [], [`巡回: 抽出の失敗が続いています（${HARBOR_URL}）`]]);
  });

  it('同じ内容で抽出の失敗が3回続いたら、ページが変わるまで AI で読まない', async () => {
    const f = standardSite();
    const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === HARBOR_URL ? { error: '応答が JSON ではありません' } : standardAi(req, model)));
    for (const day of [MONDAY, TUESDAY, WEDNESDAY]) await crawl(f, ai, day, { mode: 'all' });
    expect(ai.calls.filter((c) => c.urls[0] === HARBOR_URL)).toHaveLength(6);
    const fourth = await crawl(f, ai, THURSDAY, { mode: 'all' });
    expect(ai.calls.filter((c) => c.urls[0] === HARBOR_URL)).toHaveLength(6);
    expect(fourth.notes.join()).toContain('ページが変わるまで読みません');
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    ai.handler = standardAi;
    const fifth = await crawl(f, ai, new Date('2027-01-07T18:00:00Z'), { mode: 'all' });
    expect(fifth.published.map((p) => p.seriesId)).toEqual([HARBOR_ID]);
  });

  it('出力が上限で切れたら、本文を半分に分けて同じモデルで読み直す（高いモデルではやり直さない）', async () => {
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', `FIRST ${'filler '.repeat(1200)}SECOND ${'filler '.repeat(800)}`));
    const textOf = (req: ExtractRequest) => (req.documents[0]!.kind === 'markdown' ? req.documents[0]!.text : '');
    const ai = new FakeExtractor((req, model) => {
      if (req.documents[0]!.url !== HARBOR_URL) return standardAi(req, model);
      const text = textOf(req);
      if (text.length > 9000) return { error: '出力が上限（64000トークン）で切れました', truncated: true };
      return { series: [exHarbor({ events: text.includes('FIRST') ? exHarbor().events.slice(0, 2) : exHarbor().events.slice(2) })] };
    });
    const result = await crawl(f, ai, MONDAY);
    const harborCalls = ai.calls.filter((c) => c.urls[0] === HARBOR_URL);
    expect(harborCalls.map((c) => c.model)).toEqual(['test-small', 'test-small', 'test-small']);
    expect(result.failures).toEqual([]);
    expect(readSeries(HARBOR_ID).events.map((e) => e.eventNo)).toEqual(['#1', '#2', '#3', '#4']);
  });

  it('分けられない短い本文で出力が切れたら、高いモデルではやり直さずに失敗として記録する', async () => {
    const ai = new FakeExtractor((req, model) =>
      req.documents[0]!.url === HARBOR_URL ? { error: '出力が上限（64000トークン）で切れました', truncated: true } : standardAi(req, model),
    );
    const result = await crawl(standardSite(), ai, MONDAY);
    expect(ai.calls.filter((c) => c.urls[0] === HARBOR_URL).map((c) => c.model)).toEqual(['test-small']);
    expect(result.failures).toEqual([{ kind: '抽出', url: HARBOR_URL, error: '出力が上限（64000トークン）で切れました' }]);
  });

  it('本文は、なるべく行の区切りで半分に分ける', () => {
    expect(splitInHalf('aaaa\nbbbb\ncccc\ndddd')).toEqual(['aaaa\nbbbb', '\ncccc\ndddd']);
    expect(splitInHalf('abcdefgh')).toEqual(['abcd', 'efgh']);
  });

  it('AI の呼び出し回数の上限に達したら、その時点で止めて Issue を作る（そこまでの結果は残す）', async () => {
    const result = await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY, { config: { ...CONFIG, limits: { ...CONFIG.limits, aiCallsPerRun: 1 } } });
    expect(result.ok).toBe(false);
    expect(result.stoppedReason).toContain('AI 呼び出しの上限（1回）');
    expect(result.issues.map((i) => i.title)).toEqual(['巡回: 実行を途中で止めました']);
    expect(result.published.map((p) => p.seriesId)).toEqual([HARBOR_ID]);
    expect(readSeries(HARBOR_ID).events).toHaveLength(4);
    expect(loadState(dir).lastSuccessAt).toBeNull();
  });

  it('今月の AI 費用が上限に達していたら、AI を呼ばずに止める', async () => {
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    const f = standardSite();
    f.pages.set(HARBOR_URL, page('Test Harbor Open 2027', 'Schedule updated.'));
    const ai = new FakeExtractor(standardAi);
    const result = await crawl(f, ai, TUESDAY, { mode: 'all', config: { ...CONFIG, limits: { ...CONFIG.limits, monthlyCostUsd: 0.002 } } });
    expect(ai.calls).toEqual([]);
    expect(result.stoppedReason).toContain('今月の AI 費用が上限');
  });

  it('取得するページ数の上限に達したら止める', async () => {
    const result = await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY, { config: { ...CONFIG, limits: { ...CONFIG.limits, pagesPerRun: 1 } } });
    expect(result.ok).toBe(false);
    expect(result.stoppedReason).toContain('取得するページの上限（1件）');
  });
});

describe('runCrawl（自分の公式ページが読めないシリーズ）', () => {
  const blocked = () => {
    const f = standardSite();
    f.pages.set(HARBOR_URL, new FetchError(`ボット確認の画面が出たため取得しません（HTTP 403）: ${HARBOR_URL}`, HARBOR_URL, false));
    return f;
  };
  const resort = { venueName: 'Example Harbor Casino & Resort' };

  it('イベントが載った別の公式ページ（会場のページなど）で更新し、そのページを公式ページにする', async () => {
    const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === SCHEDULE_URL ? { series: [exHarbor(resort)] } : standardAi(req, model)));
    const result = await crawl(blocked(), ai, MONDAY);
    expect(result.reviews).toEqual([]);
    expect(result.published.map((p) => p.seriesId)).toEqual([HARBOR_ID]);
    expect(readSeries(HARBOR_ID)).toMatchObject({ officialUrl: SCHEDULE_URL, venue: { name: 'Example Harbor Casino & Resort' }, lastCheckedAt: MONDAY.toISOString() });
  });

  it('複数のシリーズが載った一覧ページで更新するときは、公式ページを変えない', async () => {
    const past = exHarbor({ knownSeriesId: '', name: 'Test Harbor Open 2026', startDate: '2026-02-10', endDate: '2026-02-20', events: [] });
    const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === SCHEDULE_URL ? { series: [exHarbor(resort), past] } : standardAi(req, model)));
    await crawl(blocked(), ai, MONDAY);
    expect(readSeries(HARBOR_ID)).toMatchObject({ officialUrl: HARBOR_URL, venue: { name: 'Example Harbor Casino & Resort' } });
  });

  it('別のページにイベントが載っていなければ、そのページでは更新しない', async () => {
    const ai = new FakeExtractor((req, model) => (req.documents[0]!.url === SCHEDULE_URL ? { series: [exHarbor({ ...resort, events: [] })] } : standardAi(req, model)));
    const result = await crawl(blocked(), ai, MONDAY);
    expect(result.published).toEqual([]);
    expect(readSeries(HARBOR_ID)).toEqual(harborSeries());
  });
});

describe('writeCrawlResult', () => {
  it('会期が終わって30日たった保留の候補は消す', async () => {
    mkdirSync(join(dir, '_pending'));
    writeFileSync(join(dir, '_pending', 'old-festival-2026.json'), JSON.stringify({ name: 'Old Festival 2026', startDate: '2026-10-01', endDate: '2026-10-05' }));
    writeFileSync(join(dir, '_pending', 'soon-festival-2027.json'), JSON.stringify({ name: 'Soon Festival 2027', startDate: '2027-03-01', endDate: '2027-03-05' }));
    await crawl(standardSite(), new FakeExtractor(standardAi), MONDAY);
    expect(readdirSync(join(dir, '_pending')).sort()).toEqual(['soon-festival-2027.json', 'test-faraway-festival-2027.json']);
  });
});
