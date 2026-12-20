// 絞り込み（SPEC.md 2章）。架空のデータ tests/fixtures/data を使う。「今日」は 2027-03-10（日本時間）
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toClientSeries } from '../../src/lib/client-data.ts';
import { loadAllSeries, loadFx } from '../../src/lib/data.ts';
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  applyFilters,
  evaluateEvent,
  parseQuery,
  relaxSuggestions,
  sharedCalendarFilters,
  toQuery,
  type FilterContext,
  type FilterOutcome,
} from '../../src/lib/filters.ts';
import type { EventCore } from '../../src/lib/types.ts';

const FIXTURES = resolve('tests/fixtures/data');
const series = loadAllSeries(FIXTURES).map(toClientSeries);
const rates = loadFx(FIXTURES).jpyPerUnit;
const NOW = Date.parse('2027-03-10T03:00:00Z');
const ctx: FilterContext = { now: NOW, rates, favorites: new Set(), excludeFinished: true };

const run = (search: string, context: FilterContext = ctx) => applyFilters(series, parseQuery(search), context);
const ids = (o: FilterOutcome) => o.results.map((r) => r.series.id);
const undeterminedIds = (o: FilterOutcome) => o.undetermined.map((r) => r.series.id);

describe('applyFilters', () => {
  it('条件が無ければ、終了したシリーズを除いて開催日順に並べる', () => {
    expect(ids(run(''))).toEqual([
      'test-cancelled-cup-2027',
      'test-asia-open-2027',
      'test-euro-series-2027',
      'test-taipei-cup-2027',
      'test-vegas-classic-2027',
      'test-island-festival-2027',
    ]);
  });

  it('カレンダーでは終了したシリーズも出す', () => {
    expect(ids(run('', { ...ctx, excludeFinished: false }))[0]).toBe('test-winter-finals-2027');
  });

  it('地域とバイインを組み合わせる。円に換算できない通貨は「判定できない」に回す', () => {
    const o = run('?region=asia&bmin=100000&bmax=300000');
    expect(ids(o)).toEqual(['test-asia-open-2027']);
    // ₩1,000,000（約11万円）と ₩2,000,000（約22万円）だけが 10〜30万円に入る
    expect(o.results[0]?.matched.map((e) => e.eventNo)).toEqual(['#2', '#3']);
    expect(undeterminedIds(o)).toEqual(['test-taipei-cup-2027']);
  });

  it('バイインの上限は「未満」、下限は「以上」', () => {
    // €300 × 160 = 48,000円
    expect(ids(run('?region=europe&bmin=48000&bmax=48001'))).toEqual(['test-euro-series-2027']);
    expect(ids(run('?region=europe&bmax=48000'))).toEqual([]);
  });

  it('ゲームが未発表のイベント・イベントが未発表のシリーズは「判定できない」', () => {
    const o = run('?game=MIXED');
    expect(ids(o)).toEqual(['test-euro-series-2027']);
    expect(undeterminedIds(o)).toEqual(['test-asia-open-2027', 'test-taipei-cup-2027', 'test-island-festival-2027']);
  });

  it('種類（ハイローラー）', () => {
    expect(ids(run('?kind=high_roller'))).toEqual(['test-asia-open-2027']);
  });

  it('国を選ぶと、その国の地域はその国だけに絞る', () => {
    expect(ids(run('?region=asia,europe&country=KR'))).toEqual(['test-asia-open-2027', 'test-euro-series-2027']);
  });

  it('キーワードは全角・半角と大文字・小文字を区別せず、空白で区切った語をすべて含むものを出す', () => {
    expect(ids(run(`?q=${encodeURIComponent('ＰＡＲＩＳ')}`))).toEqual(['test-euro-series-2027']);
    expect(ids(run(`?q=${encodeURIComponent('ソウル main')}`))).toEqual(['test-asia-open-2027']);
    expect(ids(run(`?q=${encodeURIComponent('ソウル vegas')}`))).toEqual([]);
  });

  it('期間「今月」は日本時間の今月と会期が重なるシリーズ', () => {
    expect(ids(run('?period=this_month'))).toEqual(['test-cancelled-cup-2027', 'test-asia-open-2027']);
  });

  it('期間とイベントの条件を両方指定すると、イベントの日付も期間に入るものだけを数える', () => {
    const o = run('?from=2027-04-11&to=2027-04-20&game=NLH');
    expect(ids(o)).toEqual(['test-euro-series-2027']);
    expect(o.results[0]?.matched.map((e) => e.name)).toEqual(['Euro Main Event']);
  });

  it('★のみ', () => {
    expect(ids(run('?fav=1', { ...ctx, favorites: new Set(['test-vegas-classic-2027']) }))).toEqual(['test-vegas-classic-2027']);
  });

  it('バイインが安い順。円換算できないものは最後', () => {
    expect(ids(run('?sort=buyin'))).toEqual([
      'test-euro-series-2027',
      'test-cancelled-cup-2027',
      'test-asia-open-2027',
      'test-vegas-classic-2027',
      'test-taipei-cup-2027',
      'test-island-festival-2027',
    ]);
  });
});

describe('0件のときの候補', () => {
  it('1段階ゆるめた条件と件数を出し、0件になる候補は出さない', () => {
    const state = parseQuery('?region=north_america&bmax=30000');
    expect(applyFilters(series, state, ctx).results).toEqual([]);
    const suggestions = relaxSuggestions(series, state, ctx);
    expect(suggestions.map((s) => [s.label, s.count])).toEqual([['バイインの上限を10万円未満に上げる', 1]]);
    expect(suggestions[0]?.state.bmax).toBe(100_000);
  });
});

describe('evaluateEvent（3値の判定）', () => {
  const event: EventCore = {
    id: 'x--1',
    eventNo: '#1',
    name: 'Sample',
    kind: 'side_event',
    game: null,
    formats: [],
    startDate: '2027-03-20',
    startTime: null,
    flights: [],
    buyIn: null,
    currency: 'TWD',
    guarantee: null,
  };
  const at = (search: string, e: EventCore = event) => evaluateEvent(e, parseQuery(search), rates, null);

  it('判定できない条件だけなら null、合わない条件が1つでもあれば false', () => {
    expect(at('?game=NLH')).toBeNull();
    expect(at('?bmax=100000')).toBeNull();
    expect(at('?game=NLH&kind=main')).toBe(false);
    expect(at('?game=NLH', { ...event, game: 'PLO' })).toBe(false);
    expect(at('?game=PLO', { ...event, game: 'PLO5' })).toBe(true);
    // €500 × 160 = 80,000円
    expect(at('?bmax=100000', { ...event, buyIn: 500, currency: 'EUR' })).toBe(true);
    expect(at('?bmax=80000', { ...event, buyIn: 500, currency: 'EUR' })).toBe(false);
  });
});

describe('URL のクエリ', () => {
  it('不正な値を捨て、逆順の範囲を入れ替える', () => {
    const s = parseQuery(
      '?period=custom&from=2027-05-01&to=2027-04-01&region=asia,bogus&country=KR,kr&bmin=300000&bmax=100000&game=PLO&kind=main&q=%20Seoul%20&fav=1&sort=buyin',
    );
    expect(s).toEqual({
      period: 'custom',
      from: '2027-04-01',
      to: '2027-05-01',
      regions: ['asia'],
      countries: ['KR'],
      bmin: 100_000,
      bmax: 300_000,
      games: ['PLO'],
      kinds: ['main'],
      q: 'Seoul',
      fav: true,
      sort: 'buyin',
    });
    expect(toQuery(s)).toBe(
      'period=custom&from=2027-04-01&to=2027-05-01&region=asia&country=KR&bmin=100000&bmax=300000&game=PLO&kind=main&q=Seoul&fav=1&sort=buyin',
    );
    expect(parseQuery(`?${toQuery(s)}`)).toEqual(s);
  });

  it('既定の条件は空のクエリになる', () => {
    expect(toQuery(DEFAULT_FILTERS)).toBe('');
    expect(parseQuery('')).toEqual(DEFAULT_FILTERS);
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
  });

  it('期間なしで from / to があれば期間指定として読む', () => {
    expect(parseQuery('?from=2027-04-01').period).toBe('custom');
  });

  it('カレンダーには地域・国・バイイン・★だけを引き継ぐ', () => {
    const s = parseQuery('?period=3m&region=asia&country=KR&bmin=30000&game=NLH&kind=main&q=x&fav=1&sort=buyin');
    expect(toQuery(sharedCalendarFilters(s))).toBe('region=asia&country=KR&bmin=30000&fav=1');
  });
});
