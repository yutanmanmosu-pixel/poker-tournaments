// シリーズ詳細のスケジュール表。日付ごとにまとめ、ページ内でバイインとゲームを絞り込める。スマホではカード表示
import { useMemo, useState } from 'preact/hooks';
import { BUYIN_PRESETS, GAME_GROUP_LABELS, GAME_GROUPS, GAME_LABELS, gameGroupOf, type GameGroup } from '../lib/constants.ts';
import { formatMdW } from '../lib/dates.ts';
import { DEFAULT_FILTERS, evaluateEvent } from '../lib/filters.ts';
import { compareEvents, flightsSummary, formatsLabel } from '../lib/format.ts';
import { formatMoney, formatMoneyWithYen, type JpyRates } from '../lib/fx.ts';
import type { EventCore } from '../lib/types.ts';
import { Chip } from './Chip.tsx';

function FlightDetails({ flights }: { flights: EventCore['flights'] }) {
  const summary = flightsSummary(flights);
  if (summary === null) return null;
  return (
    <details class="mt-1 text-xs text-slate-700">
      <summary class="cursor-pointer">{summary}</summary>
      <ul class="mt-1 space-y-0.5">
        {flights.map((f) => (
          <li key={`${f.label}-${f.date}-${f.time}`}>
            {f.label}: {formatMdW(f.date)} {f.time ?? '—'}
          </li>
        ))}
      </ul>
    </details>
  );
}

function groupByDate(events: EventCore[]): [string, EventCore[]][] {
  const map = new Map<string, EventCore[]>();
  for (const e of events) map.set(e.startDate, [...(map.get(e.startDate) ?? []), e]);
  return [...map.entries()];
}

export default function ScheduleSection({ events, rates }: { events: EventCore[]; rates: JpyRates }) {
  const [presetIndex, setPresetIndex] = useState<number | null>(null);
  const [games, setGames] = useState<GameGroup[]>([]);
  const sorted = useMemo(() => [...events].sort(compareEvents), [events]);
  const gamesInData = GAME_GROUPS.filter((g) => events.some((e) => e.game !== null && gameGroupOf(e.game) === g));
  const preset = presetIndex === null ? null : (BUYIN_PRESETS[presetIndex] ?? null);
  const state = { ...DEFAULT_FILTERS, games, bmin: preset?.min ?? null, bmax: preset?.max ?? null };
  const verdicts = sorted.map((e) => ({ event: e, verdict: evaluateEvent(e, state, rates, null) }));
  const shown = verdicts.filter((v) => v.verdict === true).map((v) => v.event);
  const unknown = verdicts.filter((v) => v.verdict === null).length;
  const groups = groupByDate(shown);
  const toggleGame = (g: GameGroup) => setGames((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));

  return (
    <div>
      <div class="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
        <fieldset>
          <legend class="mb-2 text-sm font-bold">バイイン（円換算）</legend>
          <div class="flex flex-wrap gap-2">
            {BUYIN_PRESETS.map((p, i) => (
              <Chip key={p.label} pressed={presetIndex === i} onClick={() => setPresetIndex(presetIndex === i ? null : i)}>
                {p.label}
              </Chip>
            ))}
          </div>
        </fieldset>
        {gamesInData.length > 0 && (
          <fieldset>
            <legend class="mb-2 text-sm font-bold">ゲーム</legend>
            <div class="flex flex-wrap gap-2">
              {gamesInData.map((g) => (
                <Chip key={g} pressed={games.includes(g)} onClick={() => toggleGame(g)}>
                  {GAME_GROUP_LABELS[g]}
                </Chip>
              ))}
            </div>
          </fieldset>
        )}
        <p class="text-sm" aria-live="polite" data-testid="schedule-count">
          {shown.length}件のイベント（全{events.length}件）
          {unknown > 0 && <span class="text-slate-700">。ほかに、条件を判定できないイベントが{unknown}件あります</span>}
        </p>
      </div>

      {shown.length === 0 ? (
        <p class="mt-3 text-sm">条件に合うイベントはありません。</p>
      ) : (
        <>
          <div class="mt-3 hidden overflow-x-auto md:block">
            <table class="w-full border-collapse text-sm">
              <caption class="sr-only">イベントのスケジュール（日付と時刻は現地）</caption>
              <thead>
                <tr class="border-b border-slate-300 text-left text-xs text-slate-600">
                  <th scope="col" class="py-2 pr-2 font-bold">
                    開始（現地）
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    #
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    イベント名
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    バイイン
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    ゲーム
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    形式
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    GTD
                  </th>
                  <th scope="col" class="pr-2 font-bold">
                    参加目安
                  </th>
                  <th scope="col" class="font-bold">
                    優勝目安
                  </th>
                </tr>
              </thead>
              {groups.map(([date, list]) => (
                <tbody key={date}>
                  <tr class="bg-slate-100">
                    <th scope="colgroup" colSpan={9} class="px-2 py-1 text-left font-bold">
                      {formatMdW(date)}
                    </th>
                  </tr>
                  {list.map((e) => (
                    <tr key={e.id} class="border-b border-slate-100 align-top">
                      <td class="py-2 pr-2 tabular-nums">{e.startTime ?? '—'}</td>
                      <td class="py-2 pr-2 tabular-nums">{e.eventNo ?? '—'}</td>
                      <td class="py-2 pr-2">
                        {e.name}
                        <FlightDetails flights={e.flights} />
                      </td>
                      <td class="py-2 pr-2 tabular-nums">{formatMoneyWithYen(e.buyIn, e.currency, rates)}</td>
                      <td class="py-2 pr-2">{e.game ? GAME_LABELS[e.game] : '—'}</td>
                      <td class="py-2 pr-2">{formatsLabel(e.formats)}</td>
                      <td class="py-2 pr-2 tabular-nums">{e.guarantee !== null ? formatMoney(e.guarantee, e.currency) : '—'}</td>
                      <td class="py-2 pr-2">—</td>
                      <td class="py-2">—</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>

          <ol class="mt-3 space-y-4 md:hidden">
            {groups.map(([date, list]) => (
              <li key={date}>
                <h3 class="text-sm font-bold">{formatMdW(date)}</h3>
                <ul class="mt-2 space-y-2">
                  {list.map((e) => (
                    <li key={e.id} class="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                      <p class="font-bold">
                        {e.eventNo ? `${e.eventNo} ` : ''}
                        {e.name}
                      </p>
                      <FlightDetails flights={e.flights} />
                      <dl class="mt-2 grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1">
                        <dt class="text-slate-600">開始（現地）</dt>
                        <dd class="tabular-nums">{e.startTime ?? '—'}</dd>
                        <dt class="text-slate-600">バイイン</dt>
                        <dd class="tabular-nums">{formatMoneyWithYen(e.buyIn, e.currency, rates)}</dd>
                        <dt class="text-slate-600">ゲーム</dt>
                        <dd>{e.game ? GAME_LABELS[e.game] : '—'}</dd>
                        <dt class="text-slate-600">形式</dt>
                        <dd>{formatsLabel(e.formats)}</dd>
                        <dt class="text-slate-600">GTD</dt>
                        <dd class="tabular-nums">{e.guarantee !== null ? formatMoney(e.guarantee, e.currency) : '—'}</dd>
                        <dt class="text-slate-600">目安</dt>
                        <dd>参加 —・優勝 —</dd>
                      </dl>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
