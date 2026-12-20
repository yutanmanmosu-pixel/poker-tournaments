// ビルド時に、ブラウザへ渡すデータだけを取り出す（出典URLなど表示しないものは渡さない）
import type { Series } from './schema.ts';
import type { ClientSeries } from './types.ts';

export function toClientSeries(series: Series): ClientSeries {
  return {
    id: series.id,
    name: series.name,
    tour: series.tour,
    venue: { ...series.venue },
    region: series.region,
    startDate: series.startDate,
    endDate: series.endDate,
    currency: series.currency,
    status: series.status,
    firstSeenAt: series.firstSeenAt,
    lastChangedAt: series.lastChangedAt,
    confidence: series.confidence,
    events: series.events.map((e) => ({
      id: e.id,
      eventNo: e.eventNo,
      name: e.name,
      kind: e.kind,
      game: e.game,
      formats: [...e.formats],
      startDate: e.startDate,
      startTime: e.startTime,
      flights: e.flights.map((f) => ({ ...f })),
      buyIn: e.buyIn,
      currency: e.currency,
      guarantee: e.guarantee,
    })),
    // 目安（SPEC.md 6章）は過去実績の取り込み（フェーズ4）で計算する。それまでは出さない
    estimate: { entries: null, firstPrize: null, currency: null, basisYear: null },
  };
}
