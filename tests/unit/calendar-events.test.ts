import { describe, expect, it } from 'vitest';
import { monthGridEvents, monthListEvents } from '../../src/lib/calendar-events.ts';

const la = { id: 'la', name: 'LA Classic', startDate: '2027-01-15', endDate: '2027-03-07', region: 'north_america' as const };
const april = { id: 'apr', name: 'April Cup', startDate: '2027-04-01', endDate: '2027-04-05', region: 'asia' as const };

describe('カレンダーのイベント', () => {
  it('月表示は開始日から終了日までの横棒。終了日は翌日（含まない）で渡す', () => {
    expect(monthGridEvents([la])).toEqual([
      {
        id: 'la',
        title: 'LA Classic',
        start: '2027-01-15',
        end: '2027-03-08',
        allDay: true,
        url: '/series/la',
        color: '#7e22ce',
        contrastColor: '#ffffff',
      },
    ]);
  });

  it('リスト表示は月ごとに1回だけ出す。続く月はその月の1日に置く', () => {
    const list = monthListEvents([la, april]);
    expect(list.map((e) => [e.id, e.start, e.title, e.end])).toEqual([
      ['la@2027-01', '2027-01-15', 'LA Classic（1/15〜3/7）', undefined],
      ['la@2027-02', '2027-02-01', 'LA Classic（1/15〜3/7）', undefined],
      ['la@2027-03', '2027-03-01', 'LA Classic（1/15〜3/7）', undefined],
      ['apr@2027-04', '2027-04-01', 'April Cup（4/1〜4/5）', undefined],
    ]);
    expect(list.every((e) => e.url.startsWith('/series/'))).toBe(true);
  });
});
