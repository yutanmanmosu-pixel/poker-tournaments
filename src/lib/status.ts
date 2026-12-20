// シリーズの状態とバッジ（SPEC.md 3章）。閲覧時の日時で判定する（毎日のビルドに頼らない）
import { RECENT_DAYS, SOON_DAYS, STATUS_LABELS, type SeriesStatus } from './constants.ts';
import { diffDays, todayIn } from './dates.ts';
import type { SeriesCore } from './types.ts';

export interface StatusInput {
  status: SeriesCore['status'];
  startDate: string;
  endDate: string;
  venue: { timezone: string };
  /** 件数だけを見る（詳細ページではイベントの id だけを渡す） */
  events: readonly unknown[];
}

export type BadgeInput = StatusInput & Pick<SeriesCore, 'firstSeenAt' | 'lastChangedAt'>;

/** 今の状態。中止・延期は保存された値を優先し、それ以外は開催地の今日の日付で決める */
export function currentStatus(series: StatusInput, now: number): SeriesStatus {
  if (series.status === 'cancelled' || series.status === 'postponed') return series.status;
  const today = todayIn(series.venue.timezone, now);
  if (today > series.endDate) return 'completed';
  if (today >= series.startDate) return 'ongoing';
  if (series.status === 'announced' || series.status === 'schedule_published') return series.status;
  return series.events.length > 0 ? 'schedule_published' : 'announced';
}

export function isFinished(series: StatusInput, now: number): boolean {
  return currentStatus(series, now) === 'completed';
}

export type BadgeKey = SeriesStatus | 'soon' | 'new' | 'updated';

export interface Badge {
  key: BadgeKey;
  label: string;
}

const RECENT_MS = RECENT_DAYS * 86_400_000;

function isRecent(iso: string, now: number): boolean {
  const t = Date.parse(iso);
  return Number.isFinite(t) && now >= t && now - t < RECENT_MS;
}

/** 状態のバッジに「まもなく」「NEW」「更新」を足す。NEW のあいだは「更新」を出さない */
export function seriesBadges(series: BadgeInput, now: number): Badge[] {
  const status = currentStatus(series, now);
  const badges: Badge[] = [{ key: status, label: STATUS_LABELS[status] }];
  if (status === 'announced' || status === 'schedule_published') {
    const days = diffDays(todayIn(series.venue.timezone, now), series.startDate);
    if (days >= 1 && days <= SOON_DAYS) badges.push({ key: 'soon', label: 'まもなく' });
  }
  if (isRecent(series.firstSeenAt, now)) {
    badges.push({ key: 'new', label: 'NEW' });
  } else if (Date.parse(series.lastChangedAt) > Date.parse(series.firstSeenAt) && isRecent(series.lastChangedAt, now)) {
    badges.push({ key: 'updated', label: '更新' });
  }
  return badges;
}

export const BADGE_CLASSES: Record<BadgeKey, string> = {
  announced: 'bg-slate-100 text-slate-700 ring-1 ring-slate-300',
  schedule_published: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300',
  ongoing: 'bg-green-700 text-white',
  completed: 'bg-slate-200 text-slate-700',
  cancelled: 'bg-red-50 text-red-800 ring-1 ring-red-300',
  postponed: 'bg-red-50 text-red-800 ring-1 ring-red-300',
  soon: 'bg-amber-50 text-amber-900 ring-1 ring-amber-400',
  new: 'bg-pink-700 text-white',
  updated: 'bg-sky-50 text-sky-900 ring-1 ring-sky-300',
};
