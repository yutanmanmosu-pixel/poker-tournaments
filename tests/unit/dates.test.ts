import { describe, expect, it } from 'vitest';
import {
  addMonths,
  formatJst,
  formatMdW,
  formatRangeJa,
  isCalendarDate,
  offsetFromJapanLabel,
  todayIn,
} from '../../src/lib/dates.ts';

describe('日付', () => {
  it('実在する日付だけを受け付ける', () => {
    expect(isCalendarDate('2027-02-28')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-1-5')).toBe(false);
  });

  it('月を足すと、月末を超える日は月末にそろえる', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-20', 3)).toBe('2027-03-20');
  });

  it('タイムゾーンごとの「今日」を出す', () => {
    const now = Date.parse('2026-12-31T16:00:00Z');
    expect(todayIn('Asia/Tokyo', now)).toBe('2027-01-01');
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-31');
  });

  it('日本語の日付と期間', () => {
    expect(formatMdW('2027-01-22')).toBe('1/22（金）');
    expect(formatRangeJa('2027-01-22', '2027-01-31')).toBe('2027年1月22日（金）〜1月31日（日）');
    expect(formatRangeJa('2026-12-28', '2027-01-03')).toBe('2026年12月28日（月）〜2027年1月3日（日）');
    expect(formatJst('2026-12-20T07:30:00Z')).toBe('2026-12-20 16:30');
  });

  it('日本との時差。会期中に夏時間が変わるときは添える', () => {
    expect(offsetFromJapanLabel('Asia/Seoul', '2027-01-22', '2027-01-31')).toBe('日本と同じ（時差なし）');
    expect(offsetFromJapanLabel('Europe/Paris', '2027-02-09', '2027-02-20')).toBe('日本より−8時間');
    expect(offsetFromJapanLabel('Europe/Monaco', '2027-03-20', '2027-04-01')).toBe('日本より−8時間（3/28以降は−7時間）');
  });
});
