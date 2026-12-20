// 為替レートの毎日の更新（SPEC.md 3章・5章・9章）。
// Frankfurter v2（各国の中央銀行などの公表レートをまとめた値）から円基準のレートを取り、
// データに出てくる通貨だけを「1通貨あたりの円」にして data/fx.json に書く。
// 取得や検査に失敗したときと、前回から大きく変わったときは書き換えない。画面は直前のレートのまま表示を続ける
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { addDays, isCalendarDate } from './dates.ts';
import { fxRatesSchema, type FxRates } from './schema.ts';

/**
 * 円を基準に、全通貨のレートを取る URL。
 * quotes で通貨を絞ると、Frankfurter が知らない通貨が1つ混じるだけで全体が 422 になるため、全部取ってから使う通貨を選ぶ
 */
export const FRANKFURTER_RATES_URL = 'https://api.frankfurter.dev/v2/rates?base=JPY';

/** 前回からこれより大きく変わった通貨があれば、自動では反映せず人の確認に回す（0.2 = ±20%） */
export const MAX_DAILY_CHANGE = 0.2;

/** 確認を頼む Issue の題名（後ろに基準日を付ける。同じ題名で始まる Issue が開いていればそこに追記する） */
export const HELD_ISSUE_TITLE = '為替レートの大きな変化を確認してください';

const round6 = (value: number) => Number(value.toPrecision(6));

export interface ToJpyOptions {
  /** 使う通貨。応答のうち、この通貨の行だけを検査して残す */
  currencies: readonly string[];
  /** 日本時間の今日（YYYY-MM-DD） */
  today: string;
  provider?: string;
}

/**
 * Frankfurter v2 の応答（[{ date, base: "JPY", quote, rate }]。rate は1円あたりの外貨）を検査し、
 * 使う通貨だけを「1通貨あたりの円」に直す。おかしな応答なら例外を投げる。
 * 応答に無かった通貨は結果に入れない（反映するかどうかは decideFxUpdate が決める）
 */
export function toJpyRates(body: unknown, options: ToJpyOptions): FxRates {
  if (!Array.isArray(body)) throw new Error('応答がレートの一覧（JSON の配列）ではありません');
  const wanted = new Set(options.currencies);
  const jpyPerUnit: Record<string, number> = {};
  let newest = '';
  for (const row of body) {
    if (!row || typeof row !== 'object') throw new Error('応答に形のおかしい行があります');
    const { date, base, quote, rate } = row as Record<string, unknown>;
    // 使わない通貨の行は見ない（ほとんど使われない通貨の値がおかしくても、更新を止めない）
    if (typeof quote !== 'string' || !wanted.has(quote)) continue;
    if (base !== 'JPY') throw new Error(`${quote} の基準通貨が JPY ではありません（${String(base)}）`);
    if (typeof date !== 'string' || !isCalendarDate(date)) throw new Error(`${quote} の基準日の形式がおかしいです（${String(date)}）`);
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) throw new Error(`${quote} のレートがおかしいです（${String(rate)}）`);
    if (Object.hasOwn(jpyPerUnit, quote)) throw new Error(`${quote} のレートが2回出てきました`);
    jpyPerUnit[quote] = round6(1 / rate);
    if (date > newest) newest = date;
  }
  if (newest === '') throw new Error('使う通貨のレートが1件もありません');
  // 日付は通貨ごとに、発表した国の日付で付く。日本より時差が先の国の分は「明日」になりうるので、1日先までは今日として扱う
  if (newest > addDays(options.today, 1)) throw new Error(`基準日（${newest}）が今日（${options.today}）より先です`);
  return fxRatesSchema.parse({
    date: newest > options.today ? options.today : newest,
    provider: options.provider ?? 'frankfurter',
    jpyPerUnit: Object.fromEntries(Object.entries(jpyPerUnit).sort(([a], [b]) => a.localeCompare(b))),
  });
}

export interface RateChange {
  currency: string;
  before: number | null;
  after: number | null;
  /** 前回からの変化率（0.05 = 5%上がった）。どちらかが無いときは null */
  change: number | null;
}

/** 使う通貨ごとに、前回と今回のレートを並べる */
export function compareRates(prev: FxRates | null, next: FxRates, currencies: readonly string[]): RateChange[] {
  return [...currencies].sort().map((currency) => {
    const before = prev?.jpyPerUnit[currency] ?? null;
    const after = next.jpyPerUnit[currency] ?? null;
    return { currency, before, after, change: before !== null && after !== null ? after / before - 1 : null };
  });
}

export function formatPercent(change: number): string {
  const pct = Math.abs(change * 100).toFixed(1);
  return `${change < 0 ? '−' : '+'}${pct}%`;
}

export type FxDecision =
  | { status: 'unchanged'; reason: string }
  | { status: 'updated'; next: FxRates; changes: RateChange[]; accepted: string[] }
  | { status: 'held'; next: FxRates; changes: RateChange[]; reasons: string[] };

export interface DecideOptions {
  /** 使う通貨。取れなかった通貨と、大きく変わった通貨をここから探す */
  currencies: readonly string[];
  maxChange?: number;
  /** 人が確認したうえで、確認が必要な変化もそのまま反映する */
  acceptLargeChange?: boolean;
}

/** 新しく取れたレートを反映するか決める。基準日が新しくなければ何もしない */
export function decideFxUpdate(prev: FxRates | null, next: FxRates, options: DecideOptions): FxDecision {
  if (prev && next.date <= prev.date) {
    return {
      status: 'unchanged',
      reason:
        next.date === prev.date
          ? `新しいレートはまだありません（${prev.date} のまま）`
          : `取れたレート（${next.date}）が今のもの（${prev.date}）より古いので使いません`,
    };
  }
  const changes = compareRates(prev, next, options.currencies);
  const max = options.maxChange ?? MAX_DAILY_CHANGE;
  const reasons: string[] = [];
  for (const c of changes) {
    if (c.after === null) reasons.push(`${c.currency} のレートを取得できませんでした`);
    else if (c.change !== null && Math.abs(c.change) > max) {
      reasons.push(`${c.currency} が前回から${formatPercent(c.change)}変わりました（1 ${c.currency} = ${c.before}円 → ${c.after}円）`);
    }
  }
  if (reasons.length > 0 && !options.acceptLargeChange) return { status: 'held', next, changes, reasons };
  return { status: 'updated', next, changes, accepted: reasons };
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  attempts?: number;
  timeoutMs?: number;
  /** やり直す前に待つ（テストでは待たないものに差し替える） */
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
}

/** JSON を取得する。通信エラー・429・5xx は間をあけてやり直し、それでも取れなければ例外を投げる */
export async function fetchJsonWithRetry(url: string, options: FetchOptions = {}): Promise<unknown> {
  const {
    fetchImpl = fetch,
    attempts = 3,
    timeoutMs = 15_000,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    userAgent,
  } = options;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: { accept: 'application/json', ...(userAgent ? { 'user-agent': userAgent } : {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return await res.json();
      lastError = new Error(`HTTP ${res.status}`);
      // 404 や 422 などは何度やっても同じなので、すぐにあきらめる
      if (res.status !== 429 && res.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await sleep(2_000 * 2 ** (attempt - 1));
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`為替レートを取得できませんでした（${url}）: ${reason}`);
}

export interface RunOptions extends FetchOptions {
  /** data/fx.json のパス */
  file: string;
  /** 使う通貨（data.ts の usedCurrencies() の結果） */
  currencies: readonly string[];
  /** 日本時間の今日（YYYY-MM-DD） */
  today: string;
  acceptLargeChange?: boolean;
  url?: string;
}

export type RunResult = (FxDecision | { status: 'error'; message: string }) & { previousDate: string | null };

/** 取得・検査・判断をして、反映してよいときだけ fx.json を書き換える */
export async function runFxUpdate(options: RunOptions): Promise<RunResult> {
  const prev = existsSync(options.file) ? fxRatesSchema.parse(JSON.parse(readFileSync(options.file, 'utf8'))) : null;
  const previousDate = prev?.date ?? null;
  let decision: FxDecision;
  try {
    if (options.currencies.length === 0) throw new Error('データに外貨が1つも無いため、為替レートを取りません');
    const body = await fetchJsonWithRetry(options.url ?? FRANKFURTER_RATES_URL, options);
    const next = toJpyRates(body, { currencies: options.currencies, today: options.today });
    decision = decideFxUpdate(prev, next, { currencies: options.currencies, acceptLargeChange: options.acceptLargeChange });
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : String(error), previousDate };
  }
  if (decision.status === 'updated') writeFileSync(options.file, `${JSON.stringify(decision.next, null, 2)}\n`);
  return { ...decision, previousDate };
}

function changeTable(changes: RateChange[]): string {
  const rows = changes.map(
    (c) => `| ${c.currency} | ${c.before ?? '—'} | ${c.after ?? '—'} | ${c.change === null ? '—' : formatPercent(c.change)} |`,
  );
  return ['| 通貨 | 前回（円） | 今回（円） | 変化 |', '| --- | ---: | ---: | ---: |', ...rows].join('\n');
}

/** 実行結果の説明（GitHub Actions の実行結果の画面と、確認を頼む Issue の本文に使う） */
export function summaryMarkdown(result: RunResult): string {
  const kept = `サイトは直前のレート（${result.previousDate ?? 'なし'}時点）のまま表示を続けます。`;
  switch (result.status) {
    case 'error':
      return `## 為替レートの更新に失敗しました\n\n${result.message}\n\n${kept}`;
    case 'unchanged':
      return `## 為替レートは変わりません\n\n${result.reason}`;
    case 'updated':
      return [
        `## 為替レートを更新しました（${result.previousDate ?? 'なし'} → ${result.next.date}、${Object.keys(result.next.jpyPerUnit).length}通貨）`,
        ...(result.accepted.length > 0 ? ['', '確認済みとして反映した変化:', ...result.accepted.map((r) => `- ${r}`)] : []),
        ...(result.changes.length > 0 ? ['', changeTable(result.changes)] : []),
      ].join('\n');
    case 'held':
      return [
        `## ${HELD_ISSUE_TITLE}（${result.next.date}）`,
        '',
        `次の通貨に確認が必要なため、自動では反映していません。${kept}`,
        '',
        ...result.reasons.map((r) => `- ${r}`),
        '',
        '公式の発表などで確かめて問題がなければ、GitHub の Actions →「為替レートの更新」→「Run workflow」で「大きな変化を確認済みとして反映する」にチェックを入れて実行してください。取得できなかった通貨は、反映すると円換算が「—」になります。',
        '',
        changeTable(result.changes),
      ].join('\n');
  }
}
