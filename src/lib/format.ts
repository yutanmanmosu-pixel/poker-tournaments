// 国名・場所・イベントの表示用の文字列
import { FORMAT_LABELS } from './constants.ts';
import { formatMd } from './dates.ts';
import type { EventCore, VenueCore } from './types.ts';

// Intl.DisplayNames の日本語名が長すぎる・なじみが薄いものだけ上書きする
const COUNTRY_NAME_OVERRIDES: Record<string, string> = {
  US: '米国',
  MO: 'マカオ',
  HK: '香港',
};

let displayNames: Intl.DisplayNames | null | undefined;

export function countryNameJa(code: string): string {
  const override = COUNTRY_NAME_OVERRIDES[code];
  if (override) return override;
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(['ja'], { type: 'region' });
    } catch {
      displayNames = null;
    }
  }
  try {
    return displayNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** 国旗の絵文字（ISO 3166-1 alpha-2 から作る） */
export function flagEmoji(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** 「韓国・済州（Jeju）」。都市の日本語名が無ければ英語だけ */
export function locationLabel(venue: Pick<VenueCore, 'city' | 'cityJa' | 'country'>): string {
  const city = venue.cityJa ? `${venue.cityJa}（${venue.city}）` : venue.city;
  return `${countryNameJa(venue.country)}・${city}`;
}

/** 複数フライトのまとめ「Day 1A–1D（1/24–1/26）」。フライトが1つ以下なら null */
export function flightsSummary(flights: EventCore['flights']): string | null {
  if (flights.length < 2) return null;
  const dates = flights.map((f) => f.date).sort();
  const first = dates[0] ?? '';
  const last = dates[dates.length - 1] ?? '';
  const range = first === last ? formatMd(first) : `${formatMd(first)}–${formatMd(last)}`;
  const letters = flights.map((f) => /([A-Z])$/.exec(f.label)?.[1] ?? null);
  const head = letters[0];
  const tail = letters[letters.length - 1];
  const label =
    head && tail && letters.every((l) => l !== null) ? `Day 1${head}–1${tail}` : `Day 1（${flights.length}フライト）`;
  return `${label}（${range}）`;
}

export function formatsLabel(formats: readonly string[]): string {
  if (formats.length === 0) return '—';
  return formats.map((f) => FORMAT_LABELS[f] ?? f).join('・');
}

/** イベント番号の並べ替え用（「#12」→ 12） */
export function eventNoValue(eventNo: string | null): number {
  const m = eventNo ? /(\d+)/.exec(eventNo) : null;
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/** イベントを開始日・開始時刻・番号の順に並べる */
export function compareEvents(a: EventCore, b: EventCore): number {
  return (
    a.startDate.localeCompare(b.startDate) ||
    (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') ||
    eventNoValue(a.eventNo) - eventNoValue(b.eventNo) ||
    a.name.localeCompare(b.name)
  );
}

export const ESTIMATE_NOTE =
  '参加数・優勝賞金の目安は、同じシリーズ・同じ会場の過去の実績から機械的に計算したもので、実際の結果を保証するものではありません。';
