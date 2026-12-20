// トップとカレンダーで共通の絞り込み部品（SPEC.md 2章のフィルター表）
import { useEffect, useState } from 'preact/hooks';
import {
  BUYIN_PRESETS,
  GAME_GROUP_LABELS,
  GAME_GROUPS,
  KIND_GROUP_LABELS,
  KIND_GROUPS,
  REGION_COLORS,
  REGION_LABELS,
  REGIONS,
  type Region,
} from '../lib/constants.ts';
import { PERIOD_LABELS, PERIODS, type FilterState } from '../lib/filters.ts';
import { countryNameJa, flagEmoji } from '../lib/format.ts';
import { Chip } from './Chip.tsx';

export interface FilterFields {
  keyword?: boolean;
  period?: boolean;
  games?: boolean;
  kinds?: boolean;
}

export const ALL_FIELDS: FilterFields = { keyword: true, period: true, games: true, kinds: true };

interface FilterPanelProps {
  state: FilterState;
  onChange: (patch: Partial<FilterState>) => void;
  /** データにある国を地域ごとに並べたもの */
  countriesByRegion: [Region, string[]][];
  fields: FilterFields;
  /** 同じページに2つ置いても id がぶつからないようにする */
  idPrefix: string;
}

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** 円 → 入力欄の「万円」 */
function toManYen(yen: number | null): string {
  return yen === null ? '' : String(yen / 10_000);
}

/** 入力欄の「万円」→ 円。空欄や数でない値は null */
function fromManYen(text: string): number | null {
  const t = text.normalize('NFKC').trim();
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 10_000) : null;
}

const LEGEND = 'mb-2 text-sm font-bold text-slate-800';
const INPUT = 'rounded-md border border-slate-400 bg-white px-2 py-1.5 text-base';

export function FilterPanel({ state, onChange, countriesByRegion, fields, idPrefix }: FilterPanelProps) {
  const [showCountries, setShowCountries] = useState(state.countries.length > 0);
  const hasCountries = state.countries.length > 0;
  // URL から国の条件を読み込んだときは、国の選択を開いておく
  useEffect(() => {
    if (hasCountries) setShowCountries(true);
  }, [hasCountries]);

  return (
    <div class="space-y-5">
      {fields.keyword && (
        <div>
          <label for={`${idPrefix}-q`} class={`block ${LEGEND}`}>
            キーワード
          </label>
          <input
            id={`${idPrefix}-q`}
            type="search"
            value={state.q}
            onInput={(e) => onChange({ q: e.currentTarget.value })}
            placeholder="大会名・会場・都市（例: 済州、Paris）"
            class={`w-full ${INPUT}`}
          />
        </div>
      )}

      {fields.period && (
        <fieldset>
          <legend class={LEGEND}>期間</legend>
          <div class="flex flex-wrap gap-2">
            {PERIODS.map((p) => (
              <Chip
                key={p}
                pressed={state.period === p}
                onClick={() => onChange(p === 'custom' ? { period: p } : { period: p, from: null, to: null })}
              >
                {PERIOD_LABELS[p]}
              </Chip>
            ))}
          </div>
          {state.period === 'custom' && (
            <div class="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <label class="flex items-center gap-1">
                開始
                <input
                  type="date"
                  value={state.from ?? ''}
                  onChange={(e) => onChange({ from: e.currentTarget.value || null })}
                  class={INPUT}
                />
              </label>
              <span aria-hidden="true">〜</span>
              <label class="flex items-center gap-1">
                終了
                <input
                  type="date"
                  value={state.to ?? ''}
                  onChange={(e) => onChange({ to: e.currentTarget.value || null })}
                  class={INPUT}
                />
              </label>
            </div>
          )}
        </fieldset>
      )}

      <fieldset>
        <legend class={LEGEND}>地域</legend>
        <div class="flex flex-wrap gap-2">
          {REGIONS.map((r) => (
            <Chip
              key={r}
              color={REGION_COLORS[r]}
              pressed={state.regions.includes(r)}
              onClick={() => onChange({ regions: toggle(state.regions, r) })}
            >
              {REGION_LABELS[r]}
            </Chip>
          ))}
        </div>
        <button
          type="button"
          class="mt-2 min-h-10 text-sm text-blue-700 underline underline-offset-2"
          aria-expanded={showCountries}
          aria-controls={`${idPrefix}-countries`}
          onClick={() => setShowCountries((v) => !v)}
        >
          {showCountries ? '国の選択を閉じる' : '国を選ぶ'}
        </button>
        <div id={`${idPrefix}-countries`} hidden={!showCountries} class="mt-1 space-y-2">
          {countriesByRegion.map(([region, codes]) => (
            <div key={region}>
              <p class="text-xs text-slate-600">{REGION_LABELS[region]}</p>
              <div class="mt-1 flex flex-wrap gap-2">
                {codes.map((c) => (
                  <Chip key={c} pressed={state.countries.includes(c)} onClick={() => onChange({ countries: toggle(state.countries, c) })}>
                    <span aria-hidden="true">{flagEmoji(c)}</span>
                    {countryNameJa(c)}
                  </Chip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend class={LEGEND}>バイイン（円換算）</legend>
        <div class="flex flex-wrap gap-2">
          {BUYIN_PRESETS.map((p) => {
            const active = state.bmin === p.min && state.bmax === p.max;
            return (
              <Chip
                key={p.label}
                pressed={active}
                onClick={() => onChange(active ? { bmin: null, bmax: null } : { bmin: p.min, bmax: p.max })}
              >
                {p.label}
              </Chip>
            );
          })}
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label class="flex items-center gap-1">
            <span class="sr-only">下限</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={toManYen(state.bmin)}
              onChange={(e) => onChange({ bmin: fromManYen(e.currentTarget.value) })}
              class={`w-20 text-right ${INPUT}`}
            />
            万円以上
          </label>
          <span aria-hidden="true">〜</span>
          <label class="flex items-center gap-1">
            <span class="sr-only">上限</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={toManYen(state.bmax)}
              onChange={(e) => onChange({ bmax: fromManYen(e.currentTarget.value) })}
              class={`w-20 text-right ${INPUT}`}
            />
            万円未満
          </label>
        </div>
        <p class="mt-1 text-xs text-slate-600">
          金額が未発表の大会や、円に換算できない通貨の大会は「判定できない」として結果から外し、件数だけを出します。
        </p>
      </fieldset>

      {fields.games && (
        <fieldset>
          <legend class={LEGEND}>ゲーム</legend>
          <div class="flex flex-wrap gap-2">
            {GAME_GROUPS.map((g) => (
              <Chip key={g} pressed={state.games.includes(g)} onClick={() => onChange({ games: toggle(state.games, g) })}>
                {GAME_GROUP_LABELS[g]}
              </Chip>
            ))}
          </div>
        </fieldset>
      )}

      {fields.kinds && (
        <fieldset>
          <legend class={LEGEND}>種類</legend>
          <div class="flex flex-wrap gap-2">
            {KIND_GROUPS.map((k) => (
              <Chip key={k} pressed={state.kinds.includes(k)} onClick={() => onChange({ kinds: toggle(state.kinds, k) })}>
                {KIND_GROUP_LABELS[k]}
              </Chip>
            ))}
          </div>
        </fieldset>
      )}

      <label class="inline-flex min-h-10 items-center gap-2 text-sm font-bold text-slate-800">
        <input type="checkbox" checked={state.fav} onChange={(e) => onChange({ fav: e.currentTarget.checked })} class="size-5" />
        ★のみ表示
      </label>
    </div>
  );
}
