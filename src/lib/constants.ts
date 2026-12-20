// 画面とデータで共通に使う定数。ブラウザにも載るので zod などの重い依存は入れない

export const REGIONS = ['asia', 'europe', 'north_america', 'oceania', 'latin_america', 'other'] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_LABELS: Record<Region, string> = {
  asia: 'アジア',
  europe: 'ヨーロッパ',
  north_america: '北米',
  oceania: 'オセアニア',
  latin_america: '中南米',
  other: 'その他',
};

// カレンダーの横棒とカードのアクセントに使う。白文字とのコントラストは WCAG AA 以上
export const REGION_COLORS: Record<Region, string> = {
  asia: '#b91c1c',
  europe: '#1d4ed8',
  north_america: '#7e22ce',
  oceania: '#0f766e',
  latin_america: '#92400e',
  other: '#475569',
};

export const SERIES_STATUSES = [
  'announced',
  'schedule_published',
  'ongoing',
  'completed',
  'cancelled',
  'postponed',
] as const;
export type SeriesStatus = (typeof SERIES_STATUSES)[number];

export const STATUS_LABELS: Record<SeriesStatus, string> = {
  announced: 'スケジュール未発表',
  schedule_published: 'スケジュール公開',
  ongoing: '開催中',
  completed: '終了',
  cancelled: '中止',
  postponed: '延期',
};

export const EVENT_KINDS = [
  'main_event',
  'high_roller',
  'super_high_roller',
  'side_event',
  'satellite',
  'other',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const KIND_LABELS: Record<EventKind, string> = {
  main_event: 'メインイベント',
  high_roller: 'ハイローラー',
  super_high_roller: 'スーパーハイローラー',
  side_event: 'サイドイベント',
  satellite: 'サテライト',
  other: 'その他',
};

// フィルターの「種類」。ハイローラーにはスーパーハイローラーを含め、サイドイベントにはサテライト（ライブ）とその他を含める
export const KIND_GROUPS = ['main', 'high_roller', 'side'] as const;
export type KindGroup = (typeof KIND_GROUPS)[number];

export const KIND_GROUP_LABELS: Record<KindGroup, string> = {
  main: 'メインイベント',
  high_roller: 'ハイローラー',
  side: 'サイドイベント',
};

export function kindGroupOf(kind: EventKind): KindGroup {
  if (kind === 'main_event') return 'main';
  if (kind === 'high_roller' || kind === 'super_high_roller') return 'high_roller';
  return 'side';
}

export const GAMES = ['NLH', 'PLO', 'PLO5', 'PLO6', 'MIXED', 'SHORT_DECK', 'OTHER'] as const;
export type Game = (typeof GAMES)[number];

export const GAME_LABELS: Record<Game, string> = {
  NLH: 'NLH',
  PLO: 'PLO',
  PLO5: 'PLO5',
  PLO6: 'PLO6',
  MIXED: 'ミックス',
  SHORT_DECK: 'ショートデック',
  OTHER: 'その他',
};

// フィルターの「ゲーム」。PLO は 4〜6枚をまとめる
export const GAME_GROUPS = ['NLH', 'PLO', 'MIXED', 'SHORT_DECK', 'OTHER'] as const;
export type GameGroup = (typeof GAME_GROUPS)[number];

export const GAME_GROUP_LABELS: Record<GameGroup, string> = {
  NLH: 'NLH',
  PLO: 'PLO（4〜6枚）',
  MIXED: 'ミックス',
  SHORT_DECK: 'ショートデック',
  OTHER: 'その他',
};

export function gameGroupOf(game: Game): GameGroup {
  if (game === 'PLO' || game === 'PLO5' || game === 'PLO6') return 'PLO';
  return game;
}

export const CONFIDENCES = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

// 形式の表示名。ここにない値は原文のまま出す
export const FORMAT_LABELS: Record<string, string> = {
  're-entry': 'リエントリー',
  freezeout: 'フリーズアウト',
  bounty: 'バウンティ',
  'mystery-bounty': 'ミステリーバウンティ',
  turbo: 'ターボ',
  '6-max': '6-max',
  ladies: '女性限定',
  seniors: 'シニア',
};

// バイイン（円換算）のプリセット。下限は以上、上限は未満
export interface BuyInPreset {
  label: string;
  min: number | null;
  max: number | null;
}

export const BUYIN_PRESETS: readonly BuyInPreset[] = [
  { label: '〜3万円', min: null, max: 30_000 },
  { label: '3〜10万円', min: 30_000, max: 100_000 },
  { label: '10〜30万円', min: 100_000, max: 300_000 },
  { label: '30〜100万円', min: 300_000, max: 1_000_000 },
  { label: '100〜300万円', min: 1_000_000, max: 3_000_000 },
  { label: '300万円〜', min: 3_000_000, max: null },
];

export const BUYIN_STEPS: readonly number[] = [30_000, 100_000, 300_000, 1_000_000, 3_000_000];

export const SOON_DAYS = 14; // 「まもなく」
export const RECENT_DAYS = 7; // 「NEW」「更新」

export const JAPAN_TIMEZONE = 'Asia/Tokyo';
