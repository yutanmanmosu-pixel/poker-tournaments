// トップ「大会を探す」のアイランド。絞り込みの状態は URL のクエリに保存する
import { useEffect, useMemo, useState } from 'preact/hooks';
import { onFavoritesChange, readFavorites, toggleFavorite } from '../lib/favorites.ts';
import {
  DEFAULT_FILTERS,
  SORT_LABELS,
  SORTS,
  activeFilterCount,
  applyFilters,
  countriesByRegionOf,
  hasEventFilters,
  parseQuery,
  relaxSuggestions,
  sharedCalendarFilters,
  toQuery,
  type FilterContext,
  type FilterState,
  type SortKey,
} from '../lib/filters.ts';
import type { JpyRates } from '../lib/fx.ts';
import type { ClientSeries } from '../lib/types.ts';
import { ALL_FIELDS, FilterPanel } from './FilterPanel.tsx';
import { SeriesCard } from './SeriesCard.tsx';

interface SearchAppProps {
  series: ClientSeries[];
  rates: JpyRates;
  /** ビルド時の日時。最初の描画をサーバー側と合わせるために使い、表示後に閲覧時の日時へ切り替える */
  buildNow: number;
}

export default function SearchApp({ series, rates, buildNow }: SearchAppProps) {
  const [state, setState] = useState<FilterState>(DEFAULT_FILTERS);
  const [now, setNow] = useState(buildNow);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => new Set());
  const [ready, setReady] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    setState(parseQuery(window.location.search));
    setNow(Date.now());
    setFavorites(readFavorites());
    setReady(true);
    const offFavorites = onFavoritesChange(() => setFavorites(readFavorites()));
    const onPopState = () => setState(parseQuery(window.location.search));
    window.addEventListener('popstate', onPopState);
    return () => {
      offFavorites();
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  // 状態を URL に書き戻す（履歴は増やさない）
  useEffect(() => {
    if (!ready) return;
    const qs = toQuery(state);
    const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', next);
  }, [state, ready]);

  // スマホの絞り込みシートを開いているあいだは、後ろの画面をスクロールさせず、Esc で閉じられるようにする
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [sheetOpen]);

  const ctx: FilterContext = useMemo(() => ({ now, rates, favorites, excludeFinished: true }), [now, rates, favorites]);
  const outcome = useMemo(() => applyFilters(series, state, ctx), [series, state, ctx]);
  const suggestions = useMemo(
    () => (outcome.results.length === 0 ? relaxSuggestions(series, state, ctx) : []),
    [outcome, series, state, ctx],
  );
  const countriesByRegion = useMemo(() => countriesByRegionOf(series), [series]);
  const update = (patch: Partial<FilterState>) => setState((prev) => ({ ...prev, ...patch }));
  const reset = () => setState((prev) => ({ ...DEFAULT_FILTERS, sort: prev.sort }));
  const onToggleFavorite = (id: string) => setFavorites(toggleFavorite(id));
  const activeCount = activeFilterCount(state);
  const eventFiltered = hasEventFilters(state);
  const calendarQuery = toQuery(sharedCalendarFilters(state));

  return (
    // data-ready: URL の条件と閲覧時の日時を読み込み終えたら "1"（E2E テストの待ち合わせに使う）
    <div class="mt-4" data-testid="search-app" data-ready={ready ? '1' : '0'}>
      <div
        id="filters"
        class={sheetOpen ? 'fixed inset-0 z-40 flex flex-col justify-end bg-slate-900/50 md:static md:block md:bg-transparent' : 'hidden md:block'}
        onClick={() => setSheetOpen(false)}
      >
        <section
          role={sheetOpen ? 'dialog' : undefined}
          aria-modal={sheetOpen ? true : undefined}
          aria-labelledby="filters-title"
          class="max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl md:max-h-none md:overflow-visible md:rounded-lg md:border md:border-slate-200 md:shadow-sm"
          onClick={(e) => e.stopPropagation()}
        >
          <div class="mb-4 flex items-center justify-between gap-2">
            <h2 id="filters-title" class="text-base font-bold">
              絞り込み
            </h2>
            <div class="flex items-center gap-2">
              {activeCount > 0 && (
                <button type="button" onClick={reset} class="min-h-10 px-2 text-sm text-blue-700 underline underline-offset-2">
                  条件をクリア
                </button>
              )}
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                class="min-h-10 rounded-md border border-slate-300 px-3 text-sm md:hidden"
              >
                閉じる
              </button>
            </div>
          </div>
          <FilterPanel state={state} onChange={update} countriesByRegion={countriesByRegion} fields={ALL_FIELDS} idPrefix="top" />
          <div class="sticky bottom-0 -mx-4 -mb-4 mt-4 border-t border-slate-200 bg-white p-4 md:hidden">
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              class="min-h-12 w-full rounded-lg bg-slate-900 font-bold text-white"
            >
              {outcome.results.length}件の大会を見る
            </button>
          </div>
        </section>
      </div>

      <section aria-labelledby="results-title" class="mt-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 id="results-title" class="text-base font-bold" aria-live="polite" data-testid="result-count">
            {outcome.results.length}件の大会
          </h2>
          <label class="flex items-center gap-2 text-sm">
            並び替え
            <select
              value={state.sort}
              onChange={(e) => update({ sort: e.currentTarget.value as SortKey })}
              class="rounded-md border border-slate-400 bg-white px-2 py-1.5 text-sm"
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {state.sort === 'prize' && (
          <p class="mt-1 text-xs text-slate-600">優勝賞金の目安が無い大会は、開催日が近い順で後ろに並べます。</p>
        )}
        {outcome.undetermined.length > 0 && (
          <p class="mt-1 text-sm text-slate-700" data-testid="undetermined-count">
            ほかに、条件を判定できない大会が{outcome.undetermined.length}件あります（金額やゲームが未発表、または円に換算できない通貨のため）。
          </p>
        )}

        {outcome.results.length === 0 ? (
          <div class="mt-3 rounded-lg border border-dashed border-slate-400 bg-white p-4" data-testid="no-results">
            <p class="font-bold">条件に合う大会はありません。</p>
            {suggestions.length > 0 && (
              <>
                <p class="mt-2 text-sm">条件をゆるめると見つかります。</p>
                <ul class="mt-2 flex flex-col gap-2">
                  {suggestions.map((s) => (
                    <li key={s.label}>
                      <button
                        type="button"
                        onClick={() => setState(s.state)}
                        class="min-h-10 rounded-md border border-slate-300 bg-slate-50 px-3 text-left text-sm hover:bg-slate-100"
                      >
                        {s.label}（{s.count}件）
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {activeCount > 0 && (
              <button type="button" onClick={reset} class="mt-3 min-h-10 text-sm text-blue-700 underline underline-offset-2">
                条件をすべてクリア
              </button>
            )}
          </div>
        ) : (
          <ul class="mt-3 grid gap-3 md:grid-cols-2" data-testid="results">
            {outcome.results.map((r) => (
              <li key={r.series.id}>
                <SeriesCard
                  result={r}
                  rates={rates}
                  now={now}
                  favorite={favorites.has(r.series.id)}
                  onToggleFavorite={onToggleFavorite}
                  filtered={eventFiltered}
                />
              </li>
            ))}
          </ul>
        )}

        {outcome.undetermined.length > 0 && (
          <details class="mt-4 rounded-lg border border-slate-200 bg-white p-3" data-testid="undetermined">
            <summary class="cursor-pointer text-sm font-bold">条件を判定できない大会（{outcome.undetermined.length}件）を見る</summary>
            <ul class="mt-3 grid gap-3 md:grid-cols-2">
              {outcome.undetermined.map((r) => (
                <li key={r.series.id}>
                  <SeriesCard
                    result={r}
                    rates={rates}
                    now={now}
                    favorite={favorites.has(r.series.id)}
                    onToggleFavorite={onToggleFavorite}
                    filtered={eventFiltered}
                  />
                </li>
              ))}
            </ul>
          </details>
        )}

        <p class="mt-6 text-sm">
          <a href={`/calendar${calendarQuery ? `?${calendarQuery}` : ''}`} class="text-blue-700 underline underline-offset-2">
            カレンダーで見る（地域・バイイン・★の条件を引き継ぎます）
          </a>
        </p>
      </section>

      <div class="h-20 md:hidden" aria-hidden="true" />
      <div class={`fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 md:hidden ${sheetOpen ? 'hidden' : ''}`}>
        <button
          type="button"
          aria-controls="filters"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
          class="min-h-12 w-full rounded-lg bg-slate-900 font-bold text-white"
          data-testid="open-filters"
        >
          絞り込み{activeCount > 0 ? `（${activeCount}）` : ''}
        </button>
      </div>
    </div>
  );
}
