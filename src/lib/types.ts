// ブラウザ側（アイランド）に渡す、表示と絞り込みに必要な分だけの形
import type { Confidence, EventKind, Game, Region, SeriesStatus } from './constants.ts';

export interface EventCore {
  id: string;
  eventNo: string | null;
  name: string;
  kind: EventKind;
  game: Game | null;
  formats: string[];
  startDate: string;
  startTime: string | null;
  flights: { label: string; date: string; time: string | null }[];
  buyIn: number | null;
  currency: string;
  guarantee: number | null;
}

export interface VenueCore {
  name: string;
  city: string;
  cityJa: string | null;
  country: string;
  timezone: string;
}

export interface SeriesCore {
  id: string;
  name: string;
  tour: string | null;
  venue: VenueCore;
  region: Region;
  startDate: string;
  endDate: string;
  currency: string | null;
  status: SeriesStatus;
  firstSeenAt: string;
  lastChangedAt: string;
  confidence: Confidence;
  events: EventCore[];
}

/** メインイベントの目安（SPEC.md 6章）。過去実績の取り込み（フェーズ4）までは常に null */
export interface MainEstimate {
  entries: number | null;
  firstPrize: number | null;
  currency: string | null;
  basisYear: number | null;
}

export interface ClientSeries extends SeriesCore {
  estimate: MainEstimate;
}
