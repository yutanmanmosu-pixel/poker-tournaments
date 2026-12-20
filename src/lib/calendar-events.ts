// カレンダー（FullCalendar）に渡すイベントを作る。ブラウザでも使うので node の機能は使わない
import { REGION_COLORS } from './constants.ts';
import { addDays, addMonths, formatMd, startOfMonth } from './dates.ts';
import type { ClientSeries } from './types.ts';

export interface CalendarEventInput {
  id: string;
  title: string;
  start: string;
  /** その日を含まない終了日（FullCalendar の決まり） */
  end?: string;
  allDay: true;
  url: string;
  color: string;
  contrastColor: string;
}

type SeriesForCalendar = Pick<ClientSeries, 'id' | 'name' | 'startDate' | 'endDate' | 'region'>;

function base(s: SeriesForCalendar) {
  return {
    allDay: true as const,
    url: `/series/${s.id}`,
    color: REGION_COLORS[s.region],
    contrastColor: '#ffffff',
  };
}

/** 月表示: シリーズを開始日から終了日までの横棒にする */
export function monthGridEvents(list: readonly SeriesForCalendar[]): CalendarEventInput[] {
  return list.map((s) => ({
    ...base(s),
    id: s.id,
    title: s.name,
    start: s.startDate,
    // FullCalendar の終了日は「その日を含まない」ので1日足す
    end: addDays(s.endDate, 1),
  }));
}

/**
 * リスト表示（スマホ）: FullCalendar のリストは複数日の予定を毎日1行ずつ繰り返すので、
 * シリーズを月ごとに1回だけ出す。最初の月は開始日に、前の月から続く月はその月の1日に置き、会期を名前に添える
 */
export function monthListEvents(list: readonly SeriesForCalendar[]): CalendarEventInput[] {
  const out: CalendarEventInput[] = [];
  for (const s of list) {
    const title = `${s.name}（${formatMd(s.startDate)}〜${formatMd(s.endDate)}）`;
    for (let month = startOfMonth(s.startDate); month <= s.endDate; month = addMonths(month, 1)) {
      const start = month < s.startDate ? s.startDate : month;
      out.push({ ...base(s), id: `${s.id}@${month.slice(0, 7)}`, title, start });
    }
  }
  return out;
}
