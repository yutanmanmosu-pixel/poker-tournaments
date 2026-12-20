// data/_meta/state.json（SPEC.md 4章）。ページごとのハッシュと取得日時、AI で読んだときのハッシュ、
// 実行の記録、API の利用量を持つ。内容が変わっていないページで AI を呼ばないための記録でもある
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

const pageStateSchema = z.object({
  /** 変換後の本文（PDF はファイルそのもの）のハッシュ */
  hash: z.string(),
  fetchedAt: z.string(),
  /** ハッシュが最後に変わった日時 */
  changedAt: z.string(),
});

const bundleStateSchema = z.object({
  /** AI で最後に読めたときの、文書のまとまりのハッシュ */
  extractedHash: z.string().nullable(),
  extractedAt: z.string().nullable(),
  /** 取得か抽出の失敗が続いている回数 */
  failures: z.int().nonnegative(),
  lastError: z.string().nullable(),
  /** 抽出に失敗したときの、文書のまとまりのハッシュ。同じ内容で失敗が続いたら、内容が変わるまで AI を呼ばない */
  failedHash: z.string().nullable().default(null),
});

const reviewStateSchema = z.object({
  /** 提案した内容のハッシュ（確認・変更・登録の日時を除く）。main の内容と一致したら、取り込まれたとみなす */
  hash: z.string(),
  kind: z.enum(['new', 'update']),
  proposedAt: z.string(),
  /** 提案のもとになった文書のまとまり */
  bundle: z.string(),
});

const runLogSchema = z.object({
  startedAt: z.string(),
  finishedAt: z.string(),
  mode: z.string(),
  ok: z.boolean(),
  pagesFetched: z.int(),
  aiCalls: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  costUsd: z.number(),
  created: z.int(),
  updated: z.int(),
  reviews: z.int(),
  failures: z.int(),
  note: z.string().nullable(),
});

const monthUsageSchema = z.object({
  aiCalls: z.int(),
  webSearches: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  costUsd: z.number(),
});

export const crawlStateSchema = z.object({
  version: z.literal(1),
  /** 最後に最後まで動いた（実行上限で止まらなかった）日時。為替の更新ジョブが「8日以上前なら Issue」に使う */
  lastSuccessAt: z.string().nullable(),
  pages: z.record(z.string(), pageStateSchema),
  bundles: z.record(z.string(), bundleStateSchema),
  /**
   * 要確認 PR にしたシリーズ（id → 提案）。取り込まれるか、新しい内容で置き換わるまでは、
   * そのシリーズの最終確認日時を更新しない（PR と main の同じ行の書き換えがぶつからないようにする）
   */
  reviews: z.record(z.string(), reviewStateSchema).default({}),
  runs: z.array(runLogSchema),
  /** 月（YYYY-MM、日本時間）ごとの API 利用量 */
  usage: z.record(z.string(), monthUsageSchema),
});

export type PageState = z.infer<typeof pageStateSchema>;
export type BundleState = z.infer<typeof bundleStateSchema>;
export type ReviewState = z.infer<typeof reviewStateSchema>;
export type RunLog = z.infer<typeof runLogSchema>;
export type MonthUsage = z.infer<typeof monthUsageSchema>;
export type CrawlState = z.infer<typeof crawlStateSchema>;

/** 実行の記録は直近の分だけ残す */
const MAX_RUNS = 60;

export function emptyState(): CrawlState {
  return { version: 1, lastSuccessAt: null, pages: {}, bundles: {}, reviews: {}, runs: [], usage: {} };
}

export function stateFilePath(dataDir: string): string {
  return join(dataDir, '_meta', 'state.json');
}

export function loadState(dataDir: string): CrawlState {
  const file = stateFilePath(dataDir);
  if (!existsSync(file)) return emptyState();
  return crawlStateSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

export function saveState(dataDir: string, state: CrawlState): void {
  const file = stateFilePath(dataDir);
  mkdirSync(dirname(file), { recursive: true });
  const sorted: CrawlState = {
    ...state,
    pages: sortKeys(state.pages),
    bundles: sortKeys(state.bundles),
    reviews: sortKeys(state.reviews),
    runs: state.runs.slice(-MAX_RUNS),
    usage: sortKeys(state.usage),
  };
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

export function monthUsage(state: CrawlState, month: string): MonthUsage {
  state.usage[month] ??= { aiCalls: 0, webSearches: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  return state.usage[month];
}

export function bundleState(state: CrawlState, key: string): BundleState {
  state.bundles[key] ??= { extractedHash: null, extractedAt: null, failures: 0, lastError: null, failedHash: null };
  return state.bundles[key];
}
