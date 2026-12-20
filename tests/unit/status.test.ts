// 状態とバッジ（SPEC.md 3章）。開催地の日付で判定する
import { describe, expect, it } from 'vitest';
import { currentStatus, seriesBadges, type BadgeInput } from '../../src/lib/status.ts';

const base: BadgeInput = {
  status: 'schedule_published',
  startDate: '2027-03-20',
  endDate: '2027-03-28',
  venue: { timezone: 'Asia/Seoul' },
  events: ['#1'],
  firstSeenAt: '2027-01-01T00:00:00Z',
  lastChangedAt: '2027-01-01T00:00:00Z',
};
const at = (iso: string) => Date.parse(iso);
const keys = (s: BadgeInput, iso: string) => seriesBadges(s, at(iso)).map((b) => b.key);

describe('currentStatus', () => {
  it('開催地の今日の日付で、開催中・終了を決める', () => {
    expect(currentStatus(base, at('2027-03-19T14:59:00Z'))).toBe('schedule_published'); // ソウル 3/19 23:59
    expect(currentStatus(base, at('2027-03-19T15:00:00Z'))).toBe('ongoing'); // ソウル 3/20 0:00
    expect(currentStatus(base, at('2027-03-28T14:59:00Z'))).toBe('ongoing');
    expect(currentStatus(base, at('2027-03-28T15:00:00Z'))).toBe('completed');
  });

  it('ラスベガスの大会は現地の日付で始まる（日本では翌日でも開始前）', () => {
    const vegas = { ...base, startDate: '2027-06-01', endDate: '2027-07-15', venue: { timezone: 'America/Los_Angeles' } };
    expect(currentStatus(vegas, at('2027-06-01T05:00:00Z'))).toBe('schedule_published'); // 現地 5/31 22:00
    expect(currentStatus(vegas, at('2027-06-01T08:00:00Z'))).toBe('ongoing'); // 現地 6/1 1:00
  });

  it('中止・延期は保存された値を優先する', () => {
    expect(currentStatus({ ...base, status: 'cancelled' }, at('2027-03-21T03:00:00Z'))).toBe('cancelled');
    expect(currentStatus({ ...base, status: 'postponed' }, at('2027-04-21T03:00:00Z'))).toBe('postponed');
  });
});

describe('seriesBadges', () => {
  it('開始の1〜14日前は「まもなく」', () => {
    expect(keys(base, '2027-03-06T03:00:00Z')).toEqual(['schedule_published', 'soon']); // 14日前
    expect(keys(base, '2027-03-05T03:00:00Z')).toEqual(['schedule_published']); // 15日前
    expect(keys(base, '2027-03-19T03:00:00Z')).toEqual(['schedule_published', 'soon']); // 前日
    expect(keys(base, '2027-03-20T03:00:00Z')).toEqual(['ongoing']);
  });

  it('初めて載せてから7日間は NEW。NEW のあいだは「更新」を出さない', () => {
    const fresh = { ...base, firstSeenAt: '2027-03-08T00:00:00Z', lastChangedAt: '2027-03-09T00:00:00Z' };
    expect(keys(fresh, '2027-03-10T03:00:00Z')).toEqual(['schedule_published', 'soon', 'new']);
    // NEW が終わっても、変更から7日以内なら「更新」を出す
    expect(keys(fresh, '2027-03-15T00:00:00Z')).toEqual(['schedule_published', 'soon', 'updated']);
    expect(keys(fresh, '2027-03-16T00:00:00Z')).toEqual(['schedule_published', 'soon']);
  });

  it('中身が変わってから7日間は「更新」', () => {
    const changed = { ...base, lastChangedAt: '2027-03-08T00:00:00Z' };
    expect(keys(changed, '2027-03-01T03:00:00Z')).toEqual(['schedule_published']);
    expect(keys(changed, '2027-03-10T03:00:00Z')).toEqual(['schedule_published', 'soon', 'updated']);
    expect(keys(changed, '2027-03-16T00:00:00Z')).toEqual(['schedule_published', 'soon']);
  });
});
