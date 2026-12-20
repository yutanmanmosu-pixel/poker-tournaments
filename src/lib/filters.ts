// トップとカレンダーの絞り込み（SPEC.md 2章）。状態は URL のクエリに保存する。
//
// イベント単位の条件（バイイン・ゲーム・種類）は「合う／合わない／判定できない」の3値で判定する。
// シリーズは、合うイベントが1件でもあれば結果に出す。合うイベントが無く、判定できないイベントがある
// （またはイベントがまだ発表されていない）シリーズは「判定できない」として結果から外し、件数を出す
import {
  BUYIN_STEPS,
  GAME_GROUPS,
  JAPAN_TIMEZONE,
  KIND_GROUPS,
  REGION_LABELS,
  REGIONS,
  gameGroupOf,
  kindGroupOf,
  type GameGroup,
  type KindGroup,
  type Region,
} from './constants.ts';
import { addMonths, endOfMonth, isCalendarDate, startOfMonth, todayIn } from './dates.ts';
import { compareEvents, countryNameJa } from './format.ts';
import { formatYenValue, toJpy, type JpyRates } from './fx.ts';
import { isFinished } from './status.ts';
import type { ClientSeries, EventCore } from './types.ts';

export const PERIODS = ['all', 'this_month', '3m', '6m', 'custom'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<Period, string> = {
  all: '指定なし',
  this_month: '今月',
  '3m': '3か月以内',
  '6m': '6か月以内',
  custom: '期間指定',
};

export const SORTS = ['date', 'buyin', 'prize'] as const;
export type SortKey = (typeof SORTS)[number];

export const SORT_LABELS: Record<SortKey, string> = {
  date: '開催日が近い順',
  buyin: 'バイインが安い順',
  prize: '優勝賞金の目安が大きい順',
};

export interface FilterState {
  period: Period;
  from: string | null;
  to: string | null;
  regions: Region[];
  countries: string[];
  /** 円換算のバイイン下限（以上） */
  bmin: number | null;
  /** 円換算のバイイン上限（未満） */
  bmax: number | null;
  games: GameGroup[];
  kinds: KindGroup[];
  q: string;
  fav: boolean;
  sort: SortKey;
}

export const DEFAULT_FILTERS: FilterState = {
  period: 'all',
  from: null,
  to: null,
  regions: [],
  countries: [],
  bmin: null,
  bmax: null,
  games: [],
  kinds: [],
  q: '',
  fav: false,
  sort: 'date',
};

export interface FilterContext {
  now: number;
  rates: JpyRates;
  favorites: ReadonlySet<string>;
  /** トップでは終了したシリーズを出さない。カレンダーでは出す */
  excludeFinished: boolean;
}

type Tri = true | false | null;

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function pickAllowed<T extends string>(values: string[], allowed: readonly T[]): T[] {
  return unique(values.filter((v): v is T => (allowed as readonly string[]).includes(v)));
}

// ---- URL のクエリ ----

export function parseQuery(search: string): FilterState {
  const p = new URLSearchParams(search);
  const list = (key: string) =>
    (p.get(key) ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  const yen = (key: string) => {
    const v = p.get(key);
    return v !== null && /^\d{1,12}$/.test(v) ? Number(v) : null;
  };
  const date = (key: string) => {
    const v = p.get(key);
    return v !== null && isCalendarDate(v) ? v : null;
  };
  const rawPeriod = p.get('period');
  let period: Period = rawPeriod !== null && (PERIODS as readonly string[]).includes(rawPeriod) ? (rawPeriod as Period) : 'all';
  let from = date('from');
  let to = date('to');
  if (rawPeriod === null && (from || to)) period = 'custom';
  if (period !== 'custom') {
    from = null;
    to = null;
  } else if (from && to && from > to) {
    [from, to] = [to, from];
  }
  let bmin = yen('bmin');
  let bmax = yen('bmax');
  if (bmin !== null && bmax !== null && bmin > bmax) [bmin, bmax] = [bmax, bmin];
  const rawSort = p.get('sort');
  return {
    period,
    from,
    to,
    regions: pickAllowed(list('region'), REGIONS),
    countries: unique(list('country').filter((c) => /^[A-Z]{2}$/.test(c))),
    bmin,
    bmax,
    games: pickAllowed(list('game'), GAME_GROUPS),
    kinds: pickAllowed(list('kind'), KIND_GROUPS),
    q: (p.get('q') ?? '').trim().slice(0, 100),
    fav: p.get('fav') === '1',
    sort: rawSort !== null && (SORTS as readonly string[]).includes(rawSort) ? (rawSort as SortKey) : 'date',
  };
}

/** 既定値と違う項目だけをクエリにする。カンマは読みやすいようにそのまま残す */
export function toQuery(state: FilterState): string {
  const parts: string[] = [];
  const add = (key: string, value: string) => parts.push(`${key}=${encodeURIComponent(value).replace(/%2C/gi, ',')}`);
  if (state.period !== 'all') add('period', state.period);
  if (state.period === 'custom') {
    if (state.from) add('from', state.from);
    if (state.to) add('to', state.to);
  }
  if (state.regions.length) add('region', state.regions.join(','));
  if (state.countries.length) add('country', state.countries.join(','));
  if (state.bmin !== null) add('bmin', String(state.bmin));
  if (state.bmax !== null) add('bmax', String(state.bmax));
  if (state.games.length) add('game', state.games.join(','));
  if (state.kinds.length) add('kind', state.kinds.join(','));
  if (state.q.trim()) add('q', state.q.trim());
  if (state.fav) add('fav', '1');
  if (state.sort !== 'date') add('sort', state.sort);
  return parts.join('&');
}

/** カレンダーと共通の条件（地域・国・バイイン・★）だけを残す */
export function sharedCalendarFilters(state: FilterState): FilterState {
  return {
    ...DEFAULT_FILTERS,
    regions: state.regions,
    countries: state.countries,
    bmin: state.bmin,
    bmax: state.bmax,
    fav: state.fav,
  };
}

export function hasEventFilters(state: FilterState): boolean {
  return state.bmin !== null || state.bmax !== null || state.games.length > 0 || state.kinds.length > 0;
}

export function activeFilterCount(state: FilterState): number {
  let n = 0;
  if (state.period !== 'all' && periodIsSet(state)) n++;
  if (state.regions.length || state.countries.length) n++;
  if (state.bmin !== null || state.bmax !== null) n++;
  if (state.games.length) n++;
  if (state.kinds.length) n++;
  if (state.q.trim()) n++;
  if (state.fav) n++;
  return n;
}

function periodIsSet(state: FilterState): boolean {
  return state.period !== 'custom' || state.from !== null || state.to !== null;
}

// ---- 判定 ----

export interface DateRange {
  from: string | null;
  to: string | null;
}

/** 期間の条件を日付の範囲にする。「今日」は日本時間で数える */
export function periodRange(state: FilterState, now: number): DateRange | null {
  const today = todayIn(JAPAN_TIMEZONE, now);
  switch (state.period) {
    case 'all':
      return null;
    case 'this_month':
      return { from: startOfMonth(today), to: endOfMonth(today) };
    case '3m':
      return { from: today, to: addMonths(today, 3) };
    case '6m':
      return { from: today, to: addMonths(today, 6) };
    case 'custom':
      return state.from || state.to ? { from: state.from, to: state.to } : null;
  }
}

function inRange(date: string, range: DateRange): boolean {
  return (range.from === null || date >= range.from) && (range.to === null || date <= range.to);
}

function overlaps(start: string, end: string, range: DateRange): boolean {
  return (range.to === null || start <= range.to) && (range.from === null || end >= range.from);
}

/** イベント1件の判定。合わない条件が1つでもあれば false、判定できない条件があれば null */
export function evaluateEvent(event: EventCore, state: FilterState, rates: JpyRates, range: DateRange | null): Tri {
  let unknown = false;
  if (state.kinds.length && !state.kinds.includes(kindGroupOf(event.kind))) return false;
  if (state.games.length) {
    if (event.game === null) unknown = true;
    else if (!state.games.includes(gameGroupOf(event.game))) return false;
  }
  if (state.bmin !== null || state.bmax !== null) {
    const yen = toJpy(event.buyIn, event.currency, rates);
    if (yen === null) unknown = true;
    else {
      if (state.bmin !== null && yen < state.bmin) return false;
      if (state.bmax !== null && yen >= state.bmax) return false;
    }
  }
  if (range && !inRange(event.startDate, range)) return false;
  return unknown ? null : true;
}

export function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

const haystacks = new WeakMap<ClientSeries, string>();

function haystackOf(series: ClientSeries): string {
  let h = haystacks.get(series);
  if (h === undefined) {
    h = normalizeText(
      [
        series.name,
        series.tour ?? '',
        series.venue.name,
        series.venue.city,
        series.venue.cityJa ?? '',
        countryNameJa(series.venue.country),
        REGION_LABELS[series.region],
        ...series.events.map((e) => e.name),
      ].join('\n'),
    );
    haystacks.set(series, h);
  }
  return h;
}

export function matchesKeyword(series: ClientSeries, q: string): boolean {
  const tokens = normalizeText(q).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const h = haystackOf(series);
  return tokens.every((t) => h.includes(t));
}

/** 国が選ばれていれば、その国の地域はその国だけに絞る（地域アジア＋国 韓国 → 韓国のみ） */
function matchesLocation(series: ClientSeries, state: FilterState, countryRegions: ReadonlyMap<string, Region>): boolean {
  if (state.regions.length === 0 && state.countries.length === 0) return true;
  if (state.countries.includes(series.venue.country)) return true;
  if (state.regions.includes(series.region)) {
    return !state.countries.some((c) => countryRegions.get(c) === series.region);
  }
  return false;
}

export interface SeriesResult {
  series: ClientSeries;
  /** 条件に合うイベント（イベントの条件が無いときは全イベント）。開始日順 */
  matched: EventCore[];
  /** 合うイベントのうち、円換算で最も安いバイイン */
  minBuyInYen: number | null;
}

export interface FilterOutcome {
  results: SeriesResult[];
  /** イベントの条件を判定できないシリーズ */
  undetermined: SeriesResult[];
}

function toResult(series: ClientSeries, events: EventCore[], rates: JpyRates): SeriesResult {
  const matched = [...events].sort(compareEvents);
  let minBuyInYen: number | null = null;
  for (const e of matched) {
    const yen = toJpy(e.buyIn, e.currency, rates);
    if (yen !== null && (minBuyInYen === null || yen < minBuyInYen)) minBuyInYen = yen;
  }
  return { series, matched, minBuyInYen };
}

export function countryRegionsOf(all: readonly ClientSeries[]): Map<string, Region> {
  return new Map(all.map((s) => [s.venue.country, s.region]));
}

/** データにある国を地域ごとに並べる（国の選択肢に使う） */
export function countriesByRegionOf(all: readonly ClientSeries[]): [Region, string[]][] {
  return REGIONS.map((r): [Region, string[]] => [
    r,
    [...new Set(all.filter((s) => s.region === r).map((s) => s.venue.country))].sort(),
  ]).filter(([, codes]) => codes.length > 0);
}

export function applyFilters(all: readonly ClientSeries[], state: FilterState, ctx: FilterContext): FilterOutcome {
  const range = periodRange(state, ctx.now);
  const eventFilters = hasEventFilters(state);
  const countryRegions = countryRegionsOf(all);
  const results: SeriesResult[] = [];
  const undetermined: SeriesResult[] = [];

  for (const series of all) {
    if (ctx.excludeFinished && isFinished(series, ctx.now)) continue;
    if (range && !overlaps(series.startDate, series.endDate, range)) continue;
    if (!matchesLocation(series, state, countryRegions)) continue;
    if (state.q.trim() && !matchesKeyword(series, state.q)) continue;
    if (state.fav && !ctx.favorites.has(series.id)) continue;

    if (!eventFilters) {
      results.push(toResult(series, series.events, ctx.rates));
      continue;
    }
    const matched: EventCore[] = [];
    let unknown = 0;
    for (const event of series.events) {
      const v = evaluateEvent(event, state, ctx.rates, range);
      if (v === true) matched.push(event);
      else if (v === null) unknown++;
    }
    if (matched.length > 0) results.push(toResult(series, matched, ctx.rates));
    else if (unknown > 0 || series.events.length === 0) undetermined.push(toResult(series, [], ctx.rates));
  }

  return { results: sortResults(results, state.sort, ctx.rates), undetermined };
}

function prizeYen(series: ClientSeries, rates: JpyRates): number | null {
  return toJpy(series.estimate.firstPrize, series.estimate.currency, rates);
}

function byDate(a: SeriesResult, b: SeriesResult): number {
  return a.series.startDate.localeCompare(b.series.startDate) || a.series.name.localeCompare(b.series.name);
}

/** 値が無いものは最後に回す */
function compareNullable(a: number | null, b: number | null, direction: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * direction;
}

export function sortResults(results: SeriesResult[], sort: SortKey, rates: JpyRates): SeriesResult[] {
  const sorted = [...results];
  if (sort === 'buyin') sorted.sort((a, b) => compareNullable(a.minBuyInYen, b.minBuyInYen, 1) || byDate(a, b));
  else if (sort === 'prize')
    sorted.sort((a, b) => compareNullable(prizeYen(a.series, rates), prizeYen(b.series, rates), -1) || byDate(a, b));
  else sorted.sort(byDate);
  return sorted;
}

// ---- 0件のときの候補 ----

export interface Suggestion {
  label: string;
  state: FilterState;
  count: number;
}

const NEXT_PERIOD: Partial<Record<Period, Period>> = { this_month: '3m', '3m': '6m', '6m': 'all', custom: 'all' };

/** 条件を1段階ゆるめた候補と、そのときの件数（0件の候補は出さない） */
export function relaxSuggestions(all: readonly ClientSeries[], state: FilterState, ctx: FilterContext): Suggestion[] {
  const candidates: { label: string; state: FilterState }[] = [];
  if (state.bmax !== null) {
    const next = BUYIN_STEPS.find((step) => step > (state.bmax ?? 0)) ?? null;
    candidates.push({
      label: next === null ? 'バイインの上限をなくす' : `バイインの上限を${formatYenValue(next)}未満に上げる`,
      state: { ...state, bmax: next },
    });
  }
  if (state.bmin !== null) {
    const prev = [...BUYIN_STEPS].reverse().find((step) => step < (state.bmin ?? 0)) ?? null;
    candidates.push({
      label: prev === null ? 'バイインの下限をなくす' : `バイインの下限を${formatYenValue(prev)}以上に下げる`,
      state: { ...state, bmin: prev },
    });
  }
  const nextPeriod = NEXT_PERIOD[state.period];
  if (nextPeriod && (state.period !== 'custom' || periodIsSet(state))) {
    candidates.push({
      label: nextPeriod === 'all' ? '期間の指定を外す' : `期間を${PERIOD_LABELS[nextPeriod]}に広げる`,
      state: { ...state, period: nextPeriod, from: null, to: null },
    });
  }
  if (state.countries.length) candidates.push({ label: '国の指定を外す', state: { ...state, countries: [] } });
  else if (state.regions.length) candidates.push({ label: '地域の指定を外す', state: { ...state, regions: [] } });
  if (state.games.length) candidates.push({ label: 'ゲームの指定を外す', state: { ...state, games: [] } });
  if (state.kinds.length) candidates.push({ label: '種類の指定を外す', state: { ...state, kinds: [] } });
  if (state.q.trim()) candidates.push({ label: 'キーワードを外す', state: { ...state, q: '' } });
  if (state.fav) candidates.push({ label: '★のみをやめる', state: { ...state, fav: false } });

  return candidates
    .map((c) => ({ ...c, count: applyFilters(all, c.state, ctx).results.length }))
    .filter((c) => c.count > 0);
}
