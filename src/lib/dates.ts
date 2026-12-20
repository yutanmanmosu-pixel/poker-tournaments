// 日付（YYYY-MM-DD の文字列）と時差の計算。日付はすべて開催地の現地日付として扱う
import { JAPAN_TIMEZONE } from './constants.ts';

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;
const DAY_MS = 86_400_000;

/** 実在する暦日の YYYY-MM-DD か */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function partsOf(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y ?? NaN, m ?? NaN, d ?? NaN];
}

export function dateToUtcMs(date: string): number {
  const [y, m, d] = partsOf(date);
  return Date.UTC(y, m - 1, d);
}

export function utcMsToDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return utcMsToDate(dateToUtcMs(date) + days * DAY_MS);
}

/** to − from の日数 */
export function diffDays(from: string, to: string): number {
  return Math.round((dateToUtcMs(to) - dateToUtcMs(from)) / DAY_MS);
}

/** 月を足す。日は月末を超えないように詰める（1/31 + 1か月 → 2/28） */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = partsOf(date);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return utcMsToDate(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, lastDay)));
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: string): string {
  return addDays(addMonths(startOfMonth(date), 1), -1);
}

/** その時点の、指定タイムゾーンでの日付 */
export function todayIn(timeZone: string, now: number | Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(typeof now === 'number' ? new Date(now) : now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function weekdayJa(date: string): string {
  return WEEKDAYS_JA[new Date(dateToUtcMs(date)).getUTCDay()] ?? '';
}

/** 「1/22」 */
export function formatMd(date: string): string {
  const [, m, d] = partsOf(date);
  return `${m}/${d}`;
}

/** 「1/22（金）」 */
export function formatMdW(date: string): string {
  return `${formatMd(date)}（${weekdayJa(date)}）`;
}

/** 「2027年1月22日（金）」 */
export function formatYmdJa(date: string): string {
  const [y, m, d] = partsOf(date);
  return `${y}年${m}月${d}日（${weekdayJa(date)}）`;
}

/** 会期「2027年1月22日（金）〜1月31日（日）」。年をまたぐときは両方に年を付ける */
export function formatRangeJa(start: string, end: string): string {
  if (start === end) return formatYmdJa(start);
  const [ys] = partsOf(start);
  const [ye, me, de] = partsOf(end);
  const tail = ys === ye ? `${me}月${de}日（${weekdayJa(end)}）` : formatYmdJa(end);
  return `${formatYmdJa(start)}〜${tail}`;
}

/** 会期の短い表示「1/22〜1/31」（年をまたぐときは「2026/12/30〜2027/1/5」） */
export function formatRangeShort(start: string, end: string): string {
  if (start === end) return formatMd(start);
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${start.slice(0, 4)}/${formatMd(start)}〜${end.slice(0, 4)}/${formatMd(end)}`;
  }
  return `${formatMd(start)}〜${formatMd(end)}`;
}

/** タイムゾーンの UTC からのずれ（分）。その日の UTC 正午の時点で測る */
export function tzOffsetMinutes(timeZone: string, date: string): number {
  const instant = new Date(dateToUtcMs(date) + DAY_MS / 2);
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(instant)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(name);
  if (!m) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -minutes : minutes;
}

function formatHourDiff(minutes: number): string {
  if (minutes === 0) return '時差なし';
  const sign = minutes < 0 ? '−' : '＋';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `${sign}${h}時間${mm ? `${mm}分` : ''}`;
}

/**
 * 日本との時差の表示。「日本より−8時間」「日本と同じ（時差なし）」。
 * 会期中に夏時間が切り替わるときは「日本より−8時間（3/28以降は−7時間）」のように両方を出す
 */
export function offsetFromJapanLabel(timeZone: string, start: string, end: string): string {
  const jp = tzOffsetMinutes(JAPAN_TIMEZONE, start);
  const first = tzOffsetMinutes(timeZone, start) - jp;
  const label = (diff: number) => (diff === 0 ? '日本と同じ（時差なし）' : `日本より${formatHourDiff(diff)}`);
  let day = addDays(start, 1);
  while (day <= end) {
    const diff = tzOffsetMinutes(timeZone, day) - tzOffsetMinutes(JAPAN_TIMEZONE, day);
    if (diff !== first) return `${label(first)}（${formatMd(day)}以降は${formatHourDiff(diff)}）`;
    day = addDays(day, 1);
  }
  return label(first);
}

/** ISO 8601 の日時を日本時間で「2026-12-20 16:30」にする */
export function formatJst(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: JAPAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}
