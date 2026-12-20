// カレンダー（FullCalendar v7 の dayGrid と list）。シリーズを開始日から終了日までの横棒で出し、地域で色分けする。
// 幅 768px 未満では月ごとのリスト表示に切り替える。地域・バイイン・★の条件はトップと共通（同じ URL のクエリ）
import { Calendar } from 'fullcalendar';
import dayGridPlugin from 'fullcalendar/daygrid';
import listPlugin from 'fullcalendar/list';
import jaLocale from 'fullcalendar/locales/ja';
import classicThemePlugin from 'fullcalendar/themes/classic';
import 'fullcalendar/skeleton.css';
import 'fullcalendar/themes/classic/theme.css';
import 'fullcalendar/themes/classic/palette.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { monthGridEvents, monthListEvents } from '../lib/calendar-events.ts';
import { JAPAN_TIMEZONE, REGION_COLORS, REGION_LABELS, REGIONS } from '../lib/constants.ts';
import { formatMd, todayIn } from '../lib/dates.ts';
import { onFavoritesChange, readFavorites } from '../lib/favorites.ts';
import {
  activeFilterCount,
  applyFilters,
  countriesByRegionOf,
  parseQuery,
  sharedCalendarFilters,
  toQuery,
  type FilterState,
} from '../lib/filters.ts';
import type { JpyRates } from '../lib/fx.ts';
import type { ClientSeries } from '../lib/types.ts';
import { FilterPanel } from './FilterPanel.tsx';

const MOBILE_QUERY = '(max-width: 767px)';

function localYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function CalendarApp({ series, rates }: { series: ClientSeries[]; rates: JpyRates }) {
  const [state, setState] = useState<FilterState>(() => sharedCalendarFilters(parseQuery(window.location.search)));
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => readFavorites());
  const [now] = useState(() => Date.now());
  const [visible, setVisible] = useState<{ start: string; end: string } | null>(null);
  const [isList, setIsList] = useState(() => window.matchMedia(MOBILE_QUERY).matches);
  // 条件付きの URL で開いたときは、条件が分かるように絞り込み欄を開いておく（スマホではカレンダーが隠れるので閉じたまま）
  const [showFilters, setShowFilters] = useState(() => activeFilterCount(state) > 0 && !isList);
  const container = useRef<HTMLDivElement>(null);
  const calendar = useRef<Calendar | null>(null);

  useEffect(() => onFavoritesChange(() => setFavorites(readFavorites())), []);

  useEffect(() => {
    const qs = toQuery(state);
    const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', next);
  }, [state]);

  // カレンダーでは終了したシリーズも出す
  const outcome = useMemo(
    () => applyFilters(series, state, { now, rates, favorites, excludeFinished: false }),
    [series, state, now, rates, favorites],
  );
  const countriesByRegion = useMemo(() => countriesByRegionOf(series), [series]);

  // 注意: FullCalendar v7 は内部でこのサイトと同じ Preact を使い、描画のたびに flushSync で
  // ページ全体の Preact の更新待ちを同期的に処理する。effect の中から FullCalendar を直接操作したり、
  // FullCalendar の通知の中で直接 setState したりすると、描画が入れ子になって再帰が止まらなくなる
  // （月の表が二重に描かれ、"Maximum call stack size exceeded" になる）。
  // そのため、FullCalendar の操作と通知の受け取りは、どちらも setTimeout で次のタスクに回す。
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const media = window.matchMedia(MOBILE_QUERY);
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      });
      timers.add(id);
    };
    const cal = new Calendar(el, {
      plugins: [dayGridPlugin, listPlugin, classicThemePlugin],
      locale: jaLocale,
      initialView: media.matches ? 'listMonth' : 'dayGridMonth',
      initialDate: todayIn(JAPAN_TIMEZONE, now),
      headerToolbar: { start: 'title', end: 'today prev,next' },
      height: 'auto',
      // 大会はすべて終日の予定なので、リスト表示の「終日」の列は出さない
      displayEventTime: false,
      // リスト表示で大会名が1行に収まらないときは折り返す（FullCalendar の CSS より優先させるため ! を付ける）
      listItemEventTitleClass: 'whitespace-normal!',
      noEventsText: 'この月に開催される大会はありません',
      datesSet: (info) => {
        const range = { start: localYmd(info.start), end: localYmd(info.end) };
        later(() => setVisible((prev) => (prev?.start === range.start && prev.end === range.end ? prev : range)));
      },
    });
    calendar.current = cal;
    later(() => cal.render());
    const onMedia = (e: MediaQueryListEvent) => {
      setIsList(e.matches);
      later(() => cal.changeView(e.matches ? 'listMonth' : 'dayGridMonth'));
    };
    media.addEventListener('change', onMedia);
    return () => {
      media.removeEventListener('change', onMedia);
      for (const id of timers) clearTimeout(id);
      cal.destroy();
      calendar.current = null;
    };
  }, []);

  useEffect(() => {
    const cal = calendar.current;
    if (!cal) return;
    const shown = outcome.results.map((r) => r.series);
    const events = isList ? monthListEvents(shown) : monthGridEvents(shown);
    // 上の注意のとおり、FullCalendar の操作は次のタスクで行う
    const id = setTimeout(() => {
      cal.removeAllEventSources();
      cal.addEventSource(events);
    });
    return () => clearTimeout(id);
  }, [outcome, isList]);

  // 表示中の月に大会が無ければ、次に大会がある月へ移るボタンを出す
  const inView = visible
    ? outcome.results.filter(({ series: s }) => s.startDate < visible.end && s.endDate >= visible.start).length
    : null;
  const next =
    visible && inView === 0
      ? outcome.results
          .map((r) => r.series)
          .filter((s) => s.startDate >= visible.end)
          .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
      : undefined;
  const qs = toQuery(state);
  const count = activeFilterCount(state);

  return (
    <div>
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-expanded={showFilters}
          aria-controls="calendar-filters"
          onClick={() => setShowFilters((v) => !v)}
          class="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold hover:bg-slate-100"
        >
          絞り込み{count > 0 ? `（${count}）` : ''}
        </button>
        <a href={`/${qs ? `?${qs}` : ''}`} class="text-sm text-blue-700 underline underline-offset-2">
          この条件で大会を探す
        </a>
      </div>
      <div id="calendar-filters" hidden={!showFilters} class="mt-3 rounded-lg border border-slate-200 bg-white p-4">
        <FilterPanel
          state={state}
          onChange={(patch) => setState((prev) => ({ ...prev, ...patch }))}
          countriesByRegion={countriesByRegion}
          fields={{}}
          idPrefix="cal"
        />
      </div>
      <p class="mt-3 text-sm" aria-live="polite" data-testid="calendar-count">
        {outcome.results.length}件のシリーズ
        {outcome.undetermined.length > 0 && `（ほかに、条件を判定できない大会が${outcome.undetermined.length}件）`}
      </p>
      <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="地域の色分け">
        {REGIONS.map((r) => (
          <li key={r} class="flex items-center gap-1.5">
            <span aria-hidden="true" class="inline-block h-3 w-5 rounded-sm" style={{ backgroundColor: REGION_COLORS[r] }} />
            {REGION_LABELS[r]}
          </li>
        ))}
      </ul>
      {next && (
        <button
          type="button"
          onClick={() => {
            const cal = calendar.current;
            if (cal) setTimeout(() => cal.gotoDate(next.startDate));
          }}
          class="mt-3 min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-100"
        >
          次に大会がある月へ（{next.name}、{formatMd(next.startDate)}〜）
        </button>
      )}
      <div ref={container} class="mt-3 rounded-lg bg-white p-2" data-testid="calendar" />
    </div>
  );
}
