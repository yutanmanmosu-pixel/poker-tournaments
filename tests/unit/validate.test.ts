// 保存前の検証ルール（SPEC.md 4章の1〜7）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBlockedDomains, loadSources, officialDomainEntries } from '../../src/lib/config.ts';
import { pastResultSchema, seriesSchema, type PastResult, type Series } from '../../src/lib/schema.ts';
import { validatePastResult, validateSeries, validateSeriesSet, type RuleContext } from '../../src/lib/validate.ts';

const FIXTURE_ROOT = resolve('tests/fixtures');
const FILE = 'test-vegas-classic-2027.json';
const base: Series = seriesSchema.parse(
  JSON.parse(readFileSync(resolve(FIXTURE_ROOT, 'data/series', FILE), 'utf8')),
);
const ctx: RuleContext = {
  blockedDomains: loadBlockedDomains(FIXTURE_ROOT),
  officialEntries: officialDomainEntries(loadSources(FIXTURE_ROOT)),
  today: '2027-03-10',
};

/** シリーズを少し変えて検証し、エラーと注意を「場所: 内容」の形で返す */
function check(change: (s: Series) => void, file = FILE) {
  const s: Series = structuredClone(base);
  change(s);
  const issues = validateSeries(s, file, ctx);
  return {
    errors: issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`),
    warnings: issues.filter((i) => i.level === 'warning').map((i) => `${i.path}: ${i.message}`),
  };
}

describe('validateSeries', () => {
  it('正しいデータはエラーも注意も出さない', () => {
    expect(check(() => {})).toEqual({ errors: [], warnings: [] });
  });

  it('ルール1: 日本国内の大会', () => {
    expect(check((s) => (s.venue.country = 'JP')).errors.join()).toContain('ルール1');
  });

  it('ルール2: オンライン開催・オンラインのイベント', () => {
    expect(check((s) => (s.name = 'Test Online Series 2027')).errors.join()).toContain('ルール2');
    expect(check((s) => (s.events[0]!.name = 'ONLINE Satellite to Main')).errors.join()).toContain('ルール2');
    // 「online」を含む別の単語では止めない
    expect(check((s) => (s.venue.name = 'Onlineville Casino')).errors).toEqual([]);
  });

  it('ルール3: 金額があるのに通貨が無い', () => {
    expect(check((s) => (s.currency = null)).errors.join()).toContain('ルール3');
  });

  it('ルール4: 日付', () => {
    expect(check((s) => (s.endDate = '2027-05-31')).errors.join()).toContain('終了日が開始日より前');
    expect(check((s) => (s.events[0]!.startDate = '2027-05-30')).errors.join()).toContain('前後1日');
    expect(check((s) => (s.events[0]!.startDate = '2027-05-31')).errors).toEqual([]);
    expect(
      check((s) => {
        s.startDate = '2029-03-10';
        s.endDate = '2029-03-20';
        s.events = [];
      }).warnings.join(),
    ).toContain('2年以上先');
  });

  it('ルール5: 金額と通貨', () => {
    expect(check((s) => (s.events[0]!.buyIn = 0)).errors.join()).toContain('バイインは0より大きい');
    expect(check((s) => (s.events[0]!.fee = 400)).errors.join()).toContain('手数料');
    expect(check((s) => (s.events[0]!.fee = 40)).errors).toEqual([]);
    expect(check((s) => (s.events[0]!.guarantee = -1)).errors.join()).toContain('保証額');
    expect(check((s) => (s.currency = 'ABC')).errors.join()).toContain('ISO 4217');
    expect(check((s) => (s.events[0]!.currency = 'EUR')).warnings.join()).toContain('シリーズの通貨');
  });

  it('ルール7: 禁止ドメインの URL', () => {
    expect(check((s) => (s.sources = ['https://www.blocked.example/series'])).errors.join()).toContain('ルール7');
    expect(check((s) => (s.events[0]!.sourceUrl = 'https://blocked.example/x')).errors.join()).toContain('ルール7');
  });

  it('公式リンクは公式ドメインに限る', () => {
    expect(check((s) => (s.officialUrl = 'https://calendar.example.net/vegas')).errors.join()).toContain('公式ドメイン');
    expect(check((s) => (s.scheduleUrl = 'https://news.example.net/vegas.pdf')).errors.join()).toContain('公式ドメイン');
  });

  it('id・ファイル名・イベントの id の決まり', () => {
    expect(check(() => {}, 'other-name.json').errors.join()).toContain('ファイル名');
    expect(check((s) => (s.events[1]!.id = s.events[0]!.id)).errors.join()).toContain('重複');
    expect(check((s) => (s.events[0]!.id = 'test-vegas-classic-2027--kickoff')).errors.join()).toContain(
      'test-vegas-classic-2027--1',
    );
    expect(check((s) => (s.venue.timezone = 'Mars/Olympus')).errors.join()).toContain('タイムゾーン');
    expect(check((s) => (s.region = 'asia')).warnings.join()).toContain('北米');
  });

  it('ファイルをまたいだ id の重複', () => {
    const issues = validateSeriesSet([
      { file: 'a.json', series: base },
      { file: 'b.json', series: base },
    ]);
    expect(issues.map((i) => i.file)).toEqual(['b.json']);
  });
});

describe('validatePastResult（ルール6）', () => {
  const result: PastResult = pastResultSchema.parse({
    lineage: 'test-vegas-classic@las-vegas',
    year: 2026,
    seriesName: 'Test Vegas Classic 2026',
    eventKey: 'main-event',
    eventName: 'Vegas Main Event',
    game: 'NLH',
    buyIn: 10000,
    currency: 'USD',
    entries: 500,
    prizePool: 4_850_000,
    firstPrize: 900_000,
    sourceUrl: 'https://www.example.com/vegas/results',
    retrievedAt: '2027-03-01T00:00:00Z',
  });
  const errors = (r: PastResult) => validatePastResult(r, 'history.json', '[0]', ctx).map((i) => i.message);

  it('正しい実績はエラーなし', () => {
    expect(errors(result)).toEqual([]);
  });

  it('エントリー数・優勝賞金・賞金プールの上限', () => {
    expect(errors({ ...result, entries: 1 }).join()).toContain('エントリー数は2以上');
    expect(errors({ ...result, firstPrize: 5_000_000 }).join()).toContain('優勝賞金が賞金プールを超えて');
    expect(errors({ ...result, prizePool: 5_300_000 }).join()).toContain('1.05');
    expect(errors({ ...result, sourceUrl: 'https://blocked.example/r' }).join()).toContain('ルール7');
  });
});
