import { REGION_COLORS } from '../lib/constants.ts';
import { formatMdW, formatRangeJa } from '../lib/dates.ts';
import type { SeriesResult } from '../lib/filters.ts';
import { ESTIMATE_NOTE, flagEmoji, locationLabel } from '../lib/format.ts';
import {
  formatEntriesApprox,
  formatMoney,
  formatMoneyWithYen,
  formatYenApprox,
  formatYenRange,
  toJpy,
  type JpyRates,
} from '../lib/fx.ts';
import { seriesBadges } from '../lib/status.ts';
import type { EventCore } from '../lib/types.ts';
import { Badges } from './Badges.tsx';
import { FavButton } from './FavButton.tsx';

/** シリーズ全体のバイインの幅「約10万〜4,100万円」。円換算できない通貨は現地通貨で出す */
export function buyInRangeText(events: readonly EventCore[], rates: JpyRates): string {
  const withAmount = events.filter((e): e is EventCore & { buyIn: number } => e.buyIn !== null);
  const first = withAmount[0];
  if (first === undefined) return '未発表';
  const yens = withAmount.map((e) => toJpy(e.buyIn, e.currency, rates)).filter((v): v is number => v !== null);
  if (yens.length === withAmount.length) return formatYenRange(Math.min(...yens), Math.max(...yens));
  const amounts = withAmount.map((e) => e.buyIn);
  const lo = Math.min(...amounts);
  const hi = Math.max(...amounts);
  const local = lo === hi ? formatMoney(lo, first.currency) : `${formatMoney(lo, first.currency)}〜${formatMoney(hi, first.currency)}`;
  return `${local}（円換算 —）`;
}

interface SeriesCardProps {
  result: SeriesResult;
  rates: JpyRates;
  now: number;
  favorite: boolean;
  onToggleFavorite: (id: string) => void;
  /** イベントの条件で絞っているとき true（見出しを「条件に合うイベント」にする） */
  filtered: boolean;
}

export function SeriesCard({ result, rates, now, favorite, onToggleFavorite, filtered }: SeriesCardProps) {
  const s = result.series;
  const main = s.events.find((e) => e.kind === 'main_event') ?? null;
  const shown = result.matched.slice(0, 3);
  const rest = result.matched.length - shown.length;
  const prizeYen = toJpy(s.estimate.firstPrize, s.estimate.currency, rates);

  return (
    <article
      data-testid="series-card"
      data-series-id={s.id}
      class="flex h-full flex-col rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
      style={{ borderLeftWidth: '6px', borderLeftColor: REGION_COLORS[s.region] }}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <h3 class="text-base leading-snug font-bold">
            <a href={`/series/${s.id}`} class="text-slate-900 underline-offset-2 hover:underline">
              {s.name}
            </a>
          </h3>
          <p class="mt-1 text-sm text-slate-700">
            <span aria-hidden="true">{flagEmoji(s.venue.country)} </span>
            {locationLabel(s.venue)}
            <span class="text-slate-500"> ／ </span>
            {s.venue.name}
          </p>
        </div>
        <FavButton active={favorite} name={s.name} onToggle={() => onToggleFavorite(s.id)} />
      </div>
      <div class="mt-2">
        <Badges badges={seriesBadges(s, now)} />
      </div>
      <dl class="mt-3 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-sm">
        <dt class="text-slate-600">会期</dt>
        <dd>
          {formatRangeJa(s.startDate, s.endDate)}
          <span class="text-slate-600">（現地）</span>
        </dd>
        <dt class="text-slate-600">バイイン</dt>
        <dd>{buyInRangeText(s.events, rates)}</dd>
        <dt class="text-slate-600">メイン</dt>
        <dd>{main ? formatMoneyWithYen(main.buyIn, main.currency, rates) : '未発表'}</dd>
        <dt class="text-slate-600">
          <abbr title={ESTIMATE_NOTE} class="no-underline">
            目安
          </abbr>
        </dt>
        <dd>
          参加 {formatEntriesApprox(s.estimate.entries)}・優勝 {formatYenApprox(prizeYen)}
          {s.estimate.basisYear !== null && <span class="text-slate-600">（{s.estimate.basisYear}年実績）</span>}
        </dd>
      </dl>
      {shown.length > 0 && (
        <div class="mt-3 border-t border-slate-100 pt-2">
          <p class="text-xs font-bold text-slate-600">{filtered ? '条件に合うイベント' : 'イベント'}</p>
          <ul class="mt-1 space-y-1 text-sm">
            {shown.map((e) => (
              <li key={e.id} class="grid grid-cols-[4.5rem_1fr] gap-x-2">
                <span class="text-slate-600 tabular-nums">{formatMdW(e.startDate)}</span>
                <span class="min-w-0">
                  {e.eventNo ? `${e.eventNo} ` : ''}
                  {e.name}
                  <span class="block text-slate-700 tabular-nums">{formatMoneyWithYen(e.buyIn, e.currency, rates)}</span>
                </span>
              </li>
            ))}
          </ul>
          {rest > 0 && <p class="mt-1 text-sm text-slate-600">ほか{rest}件</p>}
        </div>
      )}
    </article>
  );
}
