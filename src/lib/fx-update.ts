// 為替レートの毎日の更新（SPEC.md 3章・5章）。
// Frankfurter（欧州中央銀行の参照レート、EUR 基準）を取り、「1通貨あたりの円」にして data/fx.json に書く。
// 取得や検査に失敗したときと、前回から大きく変わったときは書き換えない。画面は直前のレートのまま表示を続ける
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isCalendarDate } from './dates.ts';
import { fxRatesSchema, type FxRates } from './schema.ts';

export const FRANKFURTER_LATEST = 'https://api.frankfurter.dev/v1/latest?base=EUR';

/** 前回からこれより大きく変わった通貨があれば、自動では反映せず人の確認に回す（0.2 = ±20%） */
export const MAX_DAILY_CHANGE = 0.2;

/** 大きな変化を人に確認してもらう Issue の題名（後ろに基準日を付ける。同じ題名の Issue が開いていればそこに追記する） */
export const HELD_ISSUE_TITLE = '為替レートの大きな変化を確認してください';

const round6 = (value: number) => Number(value.toPrecision(6));

/** Frankfurter の応答（EUR 基準）を検査し、「1通貨あたりの円」に直す。おかしな応答なら例外を投げる */
export function toJpyRates(body: unknown, provider = 'frankfurter'): FxRates {
  if (!body || typeof body !== 'object') throw new Error('応答が JSON のオブジェクトではありません');
  const { base, date, rates } = body as { base?: unknown; date?: unknown; rates?: unknown };
  if (base !== 'EUR') throw new Error(`基準通貨が EUR ではありません（${String(base)}）`);
  if (typeof date !== 'string' || !isCalendarDate(date)) throw new Error(`基準日の形式がおかしいです（${String(date)}）`);
  if (!rates || typeof rates !== 'object') throw new Error('レートの一覧がありません');
  const entries = Object.entries(rates as Record<string, unknown>);
  for (const [currency, value] of entries) {
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`通貨コードがおかしいです（${currency}）`);
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`${currency} のレートがおかしいです（${String(value)}）`);
    }
  }
  const perEur = rates as Record<string, number>;
  const jpyPerEur = perEur.JPY;
  if (jpyPerEur === undefined) throw new Error('円（JPY）のレートがありません');
  const jpyPerUnit: Record<string, number> = { EUR: round6(jpyPerEur) };
  for (const [currency, value] of Object.entries(perEur)) {
    if (currency !== 'JPY') jpyPerUnit[currency] = round6(jpyPerEur / value);
  }
  return fxRatesSchema.parse({
    date,
    provider,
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

/** 前回と今回のレートを通貨ごとに並べる */
export function compareRates(prev: FxRates, next: FxRates): RateChange[] {
  const currencies = [...new Set([...Object.keys(prev.jpyPerUnit), ...Object.keys(next.jpyPerUnit)])].sort();
  return currencies.map((currency) => {
    const before = prev.jpyPerUnit[currency] ?? null;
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
  /** 日本時間の今日（YYYY-MM-DD）。これより先の基準日は受け付けない */
  today: string;
  maxChange?: number;
  /** 人が確認したうえで、大きな変化もそのまま反映する */
  acceptLargeChange?: boolean;
}

/** 新しく取れたレートを反映するか決める。基準日が新しくなければ何もしない */
export function decideFxUpdate(prev: FxRates | null, next: FxRates, options: DecideOptions): FxDecision {
  if (next.date > options.today) throw new Error(`基準日（${next.date}）が今日（${options.today}）より先です`);
  if (prev && next.date <= prev.date) {
    return {
      status: 'unchanged',
      reason:
        next.date === prev.date
          ? `新しいレートはまだありません（${prev.date} のまま）`
          : `取れたレート（${next.date}）が今のもの（${prev.date}）より古いので使いません`,
    };
  }
  const changes = prev ? compareRates(prev, next) : [];
  const max = options.maxChange ?? MAX_DAILY_CHANGE;
  const reasons: string[] = [];
  for (const c of changes) {
    if (c.after === null) reasons.push(`${c.currency} のレートがなくなりました`);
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
      // 404 などは何度やっても同じなので、すぐにあきらめる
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
    const body = await fetchJsonWithRetry(options.url ?? FRANKFURTER_LATEST, options);
    decision = decideFxUpdate(prev, toJpyRates(body), {
      today: options.today,
      acceptLargeChange: options.acceptLargeChange,
    });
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

/** 実行結果の説明（GitHub Actions の実行結果の画面と、要確認の Issue の本文に使う） */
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
        ...(result.accepted.length > 0 ? ['', '確認済みとして反映した大きな変化:', ...result.accepted.map((r) => `- ${r}`)] : []),
        ...(result.changes.length > 0 ? ['', changeTable(result.changes)] : []),
      ].join('\n');
    case 'held':
      return [
        `## ${HELD_ISSUE_TITLE}（${result.next.date}）`,
        '',
        `前回（${result.previousDate}）から大きく変わった通貨があるため、自動では反映していません。${kept}`,
        '',
        ...result.reasons.map((r) => `- ${r}`),
        '',
        '公式の発表などで確かめて問題がなければ、GitHub の Actions →「為替レートの更新」→「Run workflow」で「大きな変化を確認済みとして反映する」にチェックを入れて実行してください。',
        '',
        changeTable(result.changes),
      ].join('\n');
  }
}
