// AI に渡す本文の作り方と、AI の出力をサイトのデータに整える処理（SPEC.md 4章・5章・7章）
import { describe, expect, it } from 'vitest';
import { estimateInputTokens } from '../../src/crawl/ai.ts';
import { htmlToContent, pdfPageCount } from '../../src/crawl/content.ts';
import type { ExtractedEvent, ExtractedSeries } from '../../src/crawl/extraction.ts';
import { decideChange, findMatch, finalizeEvents, nameSimilarity, overlapRatio } from '../../src/crawl/merge.ts';
import {
  cleanEventName,
  guardKind,
  lineageBaseName,
  normalizeEventNo,
  normalizeExtraction,
  resolveEventCurrency,
  type CandidateEvent,
  type NormalizeContext,
  type SeriesCandidate,
} from '../../src/crawl/normalize.ts';
import { combineExtractions } from '../../src/crawl/run.ts';
import { officialDomainEntries } from '../../src/lib/config.ts';
import type { Series } from '../../src/lib/schema.ts';

const PAGE = 'https://www.example.com/festival-2027';
const CTX: NormalizeContext = {
  documentUrls: [PAGE],
  links: new Set([`${PAGE}/schedule.pdf`, 'https://www.example.com/other-2027', 'https://www.unofficial.example.net/x']),
  blockedDomains: ['blocked.example'],
  officialEntries: officialDomainEntries([{ id: 'example', name: 'Example', kind: 'official', url: 'https://www.example.com' }]),
};

function ev(over: Partial<ExtractedEvent> = {}): ExtractedEvent {
  return {
    eventNo: '#1',
    name: 'Main Event',
    eventKey: 'main-event',
    kind: 'main_event',
    game: 'NLH',
    formats: [],
    startDate: '2027-02-12',
    startTime: '12:00',
    flights: [],
    buyIn: 1000,
    fee: null,
    currency: '',
    guarantee: null,
    startingStack: null,
    levelMinutes: null,
    online: false,
    sourceUrl: PAGE,
    ...over,
  };
}

function series(over: Partial<ExtractedSeries> = {}): ExtractedSeries {
  return {
    knownSeriesId: '',
    name: 'Example Festival 2027',
    officialPageUrl: '',
    scheduleUrl: '',
    startDate: '2027-02-10',
    endDate: '2027-02-20',
    venueName: 'Example Casino',
    city: 'Sample City',
    cityJa: '',
    country: 'MT',
    timezone: 'Europe/Malta',
    currency: 'EUR',
    state: 'scheduled',
    online: false,
    events: [ev()],
    ...over,
  };
}

describe('htmlToContent（AI に渡す本文）', () => {
  const html = `<html><head><title>Festival</title><script>var x = 1;</script></head><body>
    <nav><a href="/menu">Menu item</a></nav>
    <main><h2>Schedule</h2><p>${'The festival runs for ten days with many events. '.repeat(6)}</p>
      <a href="/festival-2027/schedule.pdf#page=2">Download schedule</a>
      <a href="https://www.blocked.example/bonus">Claim bonus</a>
      <img src="/logo.png" alt="logo"></main>
    <footer>Copyright</footer></body></html>`;
  const content = htmlToContent(html, PAGE, ['blocked.example']);

  it('本文（main）だけを Markdown にし、メニュー・スクリプト・画像は入れない', () => {
    expect(content.markdown.startsWith('# Festival')).toBe(true);
    expect(content.markdown).toContain('## Schedule');
    expect(content.markdown).not.toContain('Menu item');
    expect(content.markdown).not.toContain('var x');
    expect(content.markdown).not.toContain('logo');
    expect(content.markdown).not.toContain('Copyright');
  });

  it('リンクは絶対 URL にし（# 以降は除く）、禁止ドメインのリンクは文字だけにする', () => {
    expect(content.markdown).toContain('[Download schedule](https://www.example.com/festival-2027/schedule.pdf)');
    expect(content.markdown).toContain('Claim bonus');
    expect(content.markdown).not.toContain('blocked.example');
    expect(content.links).toEqual(['https://www.example.com/festival-2027/schedule.pdf']);
  });

  it('本文がほとんど無いページは textLength が小さい（ブラウザで描画し直す目印）', () => {
    expect(htmlToContent('<html><body><div id="app"></div></body></html>', PAGE, []).textLength).toBeLessThan(200);
  });

  it('PDF のページ数を数え、入力トークン数を多めに見積もる', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 /Type /Pages /Count 2 /Type /Page /Type /Page');
    expect(pdfPageCount(pdf)).toBe(2);
    expect(estimateInputTokens([{ url: PAGE, kind: 'pdf', bytes: pdf }, { url: PAGE, kind: 'markdown', text: 'x'.repeat(2500) }], pdfPageCount)).toBe(
      3000 + 2 * 4600 + 1000,
    );
  });
});

describe('normalizeExtraction（AI の出力を整える）', () => {
  it('イベント名から番号・予選日・保証額・スポンサー表記を除く', () => {
    expect(cleanEventName('APT Event #12: Main Event - Day 1A')).toBe('Main Event');
    expect(cleanEventName('#5 Mystery Bounty KRW 200,000,000 GTD')).toBe('Mystery Bounty');
    expect(cleanEventName('National Championship Sponsored by Example Poker')).toBe('National Championship');
    expect(cleanEventName('High Roller (presented by Example)')).toBe('High Roller');
  });

  it('番号は "#12" の形にそろえる', () => {
    expect(normalizeEventNo('Event #12')).toBe('#12');
    expect(normalizeEventNo('12')).toBe('#12');
    expect(normalizeEventNo('N5')).toBe('#N5');
    expect(normalizeEventNo('')).toBeNull();
    expect(normalizeEventNo('Day 2')).toBeNull();
  });

  it('名前から明らかなイベントの種類は直す（Mini Main Event はメインイベントではない、サテライト）', () => {
    expect(guardKind('main_event', 'Mini Main Event')).toBe('side_event');
    expect(guardKind('main_event', "Women's Main Event")).toBe('side_event');
    expect(guardKind('side_event', 'Mega Satellite to Main Event')).toBe('satellite');
    expect(guardKind('main_event', 'Main Event')).toBe('main_event');
  });

  it('オンラインのシリーズ・イベントと日本開催は除き、理由を残す', () => {
    const { candidates, notes } = normalizeExtraction(
      {
        series: [
          series({ events: [ev(), ev({ eventNo: '#2', name: 'Online Satellite', kind: 'satellite' }), ev({ eventNo: '#3', name: 'Turbo', online: true })] }),
          series({ name: 'Example Tokyo 2027', country: 'JP' }),
          series({ name: 'Example Online Series 2027', online: true }),
        ],
      },
      CTX,
    );
    expect(candidates.map((c) => c.name)).toEqual(['Example Festival 2027']);
    expect(candidates[0]!.events.map((e) => e.name)).toEqual(['Main Event']);
    expect(notes).toEqual([
      'オンラインのイベントを除外: Example Festival 2027 / Online Satellite',
      'オンラインのイベントを除外: Example Festival 2027 / Turbo',
      '日本開催のため除外: Example Tokyo 2027',
      'オンライン開催のため除外: Example Online Series 2027',
    ]);
  });

  it('公式ページ・スケジュールの URL は、本文のリンクにある公式ドメインのものだけを使う', () => {
    const pick = (officialPageUrl: string, scheduleUrl = '') => {
      const c = normalizeExtraction({ series: [series({ officialPageUrl, scheduleUrl })] }, CTX).candidates[0]!;
      return [c.officialPageUrl, c.scheduleUrl];
    };
    expect(pick('https://www.example.com/other-2027', `${PAGE}/schedule.pdf`)).toEqual(['https://www.example.com/other-2027', `${PAGE}/schedule.pdf`]);
    expect(pick('https://www.example.com/made-up-by-ai')).toEqual([null, null]); // 本文に無いリンク
    expect(pick('https://www.unofficial.example.net/x')).toEqual([null, null]); // 公式ドメインでない
  });

  it('同じ番号が別々に返ったら、予選日（flights）として1件にまとめる', () => {
    const c = normalizeExtraction(
      {
        series: [
          series({
            events: [
              ev({ eventNo: '#2', name: 'Main Event', startDate: '2027-02-13', flights: [{ label: 'Day 1B', date: '2027-02-13', time: '13:00' }] }),
              ev({ eventNo: '#2', name: 'Main Event', startDate: '2027-02-12', flights: [{ label: 'Day 1A', date: '2027-02-12', time: '12:00' }] }),
            ],
          }),
        ],
      },
      CTX,
    ).candidates[0]!;
    expect(c.events).toHaveLength(1);
    expect(c.events[0]).toMatchObject({ startDate: '2027-02-12', startTime: '12:00' });
    expect(c.events[0]!.flights.map((f) => f.label)).toEqual(['Day 1A', 'Day 1B']);
  });

  it('値の形がおかしいものは捨てる（不明は null）', () => {
    const c = normalizeExtraction(
      {
        series: [
          series({
            timezone: 'Mars/Base',
            currency: 'EURO',
            events: [ev({ game: 'UNKNOWN', buyIn: 0, fee: 2000, startTime: '25:00', formats: ['Re-Entry', 're-entry'], sourceUrl: 'https://elsewhere.example.org' })],
          }),
        ],
      },
      CTX,
    ).candidates[0]!;
    expect(c.venue.timezone).toBeNull();
    expect(c.currency).toBeNull();
    expect(c.events[0]).toMatchObject({ game: null, buyIn: null, startTime: null, formats: ['re-entry'], sourceUrl: PAGE });
  });

  it('イベントの通貨は、書かれた通貨 → シリーズの通貨 → （金額が無いときだけ）国の通貨', () => {
    const e = (over: Partial<CandidateEvent>): CandidateEvent => ({ ...normalizeExtraction({ series: [series()] }, CTX).candidates[0]!.events[0]!, ...over });
    expect(resolveEventCurrency(e({ currency: 'USD' }), 'EUR', 'MT')).toBe('USD');
    expect(resolveEventCurrency(e({ currency: null }), 'EUR', 'MT')).toBe('EUR');
    expect(resolveEventCurrency(e({ currency: null, buyIn: null }), null, 'KR')).toBe('KRW');
    expect(resolveEventCurrency(e({ currency: null }), null, 'KR')).toBeNull(); // 金額があるのに通貨が分からない
  });

  it('系譜の名前は、年と「, 国名」を除いたもの', () => {
    expect(lineageBaseName('APT Jeju Classic, South Korea 2027')).toBe('APT Jeju Classic');
    expect(lineageBaseName('2027 WSOP Europe')).toBe('WSOP Europe');
  });

  it('長いページを分けて読んだ結果を、同じシリーズごとにまとめる', () => {
    const merged = combineExtractions([
      { series: [series({ endDate: '2027-02-15', venueName: '', events: [ev()] })] },
      { series: [series({ startDate: '2027-02-12', endDate: '2027-02-20', events: [ev({ eventNo: '#9', name: 'Closer' })] })] },
    ]);
    expect(merged.series).toHaveLength(1);
    expect(merged.series[0]).toMatchObject({ startDate: '2027-02-10', endDate: '2027-02-20', venueName: 'Example Casino' });
    expect(merged.series[0]!.events.map((e) => e.eventNo)).toEqual(['#1', '#9']);
  });
});

const existing = (over: Partial<Series>): Series => ({
  id: 'example-festival-2027',
  lineage: 'example-festival@sample-city',
  name: 'Example Festival 2027',
  tour: null,
  venue: { name: 'Example Casino', city: 'Sample City', cityJa: null, country: 'MT', timezone: 'Europe/Malta' },
  region: 'europe',
  startDate: '2027-02-10',
  endDate: '2027-02-20',
  currency: 'EUR',
  status: 'announced',
  officialUrl: PAGE,
  scheduleUrl: null,
  sources: [PAGE],
  lastCheckedAt: '2026-12-01T00:00:00Z',
  lastChangedAt: '2026-12-01T00:00:00Z',
  firstSeenAt: '2026-12-01T00:00:00Z',
  confidence: 'low',
  events: [],
  ...over,
});

const candidate = (over: Partial<ExtractedSeries>): SeriesCandidate => normalizeExtraction({ series: [series(over)] }, CTX).candidates[0]!;

describe('findMatch（登録済みのシリーズとの突き合わせ）', () => {
  const a = existing({});
  const b = existing({ id: 'example-high-roller-2027', name: 'Example High Roller Series 2027', lineage: 'example-high-roller@sample-city', startDate: '2027-02-20', endDate: '2027-03-01' });

  it('AI が挙げた id は、会期が重なるときだけ認める', () => {
    expect(findMatch(candidate({ knownSeriesId: 'example-festival-2027' }), [a, b])?.id).toBe('example-festival-2027');
    expect(findMatch(candidate({ knownSeriesId: 'example-festival-2027', name: 'Other 2027', startDate: '2027-06-01', endDate: '2027-06-05' }), [a, b])).toBeNull();
  });

  it('系譜（名前と都市）と年が同じなら同じシリーズ', () => {
    expect(findMatch(candidate({ name: 'Example Festival, Malta 2027' }), [a, b])?.id).toBe('example-festival-2027');
  });

  it('同じ会場で会期の大半が重なるなら、名前の表記が違っても同じシリーズ。1日だけ重なる別のシリーズは別', () => {
    expect(findMatch(candidate({ name: 'The Big Winter Classic', startDate: '2027-02-09' }), [a])?.id).toBe('example-festival-2027');
    expect(findMatch(candidate({ name: 'The Big Winter Classic', startDate: '2027-03-01', endDate: '2027-03-10' }), [b])).toBeNull();
    expect(overlapRatio({ startDate: '2027-02-25', endDate: '2027-03-07' }, { startDate: '2027-03-07', endDate: '2027-03-20' })).toBeCloseTo(1 / 11);
  });

  it('名前の似ている度合い', () => {
    expect(nameSimilarity('Example Festival 2027', 'Example Festival 2028')).toBe(1);
    expect(nameSimilarity('Example Festival', 'Other Cup')).toBe(0);
  });
});

describe('finalizeEvents と decideChange', () => {
  it('番号の無い同じ名前のイベントは、id に開始日を足して見分ける', () => {
    const c = candidate({
      events: [
        ev({ eventNo: '', name: 'Nightly Freezeout', kind: 'side_event', startDate: '2027-02-10' }),
        ev({ eventNo: '', name: 'Nightly Freezeout', kind: 'side_event', startDate: '2027-02-11' }),
        ev({ eventNo: '#1', name: 'Main Event', startDate: '2027-02-12' }),
      ],
    });
    const { events } = finalizeEvents('example-festival-2027', c.events, 'EUR', 'MT');
    expect(events.map((e) => e.id)).toEqual([
      'example-festival-2027--nightly-freezeout-2027-02-10',
      'example-festival-2027--nightly-freezeout-2027-02-11',
      'example-festival-2027--1',
    ]);
  });

  it('通貨が決まらない金額付きのイベントは除き、理由を残す', () => {
    const c = candidate({ currency: '', events: [ev()] });
    expect(finalizeEvents('example-festival-2027', c.events, null, 'XX')).toEqual({ events: [], dropped: ['通貨が分からないイベントを除外: Main Event'] });
  });

  it('検証エラー・2年以上先・会期の変更・30%以上の減少・都市の変更は要確認、それ以外は公開してよい', () => {
    const prev = existing({ events: [] });
    const next = existing({ endDate: '2027-02-21' });
    expect(decideChange(prev, next, []).reviewReasons).toEqual(['会期が変わりました（2027-02-10〜2027-02-20 → 2027-02-10〜2027-02-21、ルール8）']);
    expect(decideChange(prev, existing({ status: 'schedule_published' }), [])).toMatchObject({ kind: 'update', reviewReasons: [] });
    expect(decideChange(prev, existing({}), [])).toMatchObject({ kind: 'same', changes: [] });
    expect(decideChange(prev, existing({ venue: { ...prev.venue, city: 'Other Town' } }), []).reviewReasons.join()).toContain('開催都市が変わりました');
    expect(decideChange(null, next, [{ level: 'warning', file: 'f', path: 'startDate', message: '2年以上先の日付です。公開前に確認してください（ルール4）' }]).reviewReasons).toEqual([
      '2年以上先の日付です（ルール4）',
    ]);
    expect(decideChange(null, next, [{ level: 'warning', file: 'f', path: 'region', message: '地域が違います' }]).reviewReasons).toEqual([]);
  });
});
