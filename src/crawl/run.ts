// 1回の巡回（SPEC.md 5章「1回の巡回の流れ」）。
// 発見 → 取得 → 差分判定（変化が無ければ AI を呼ばない）→ AI 抽出（Haiku、検証に落ちたら Sonnet で1回だけ）→ 検証 → 反映。
// 反映は「公開してよい変更」「要確認 PR にする変更」「Issue で知らせること」に分けて返し、ファイルへの書き込みは writeCrawlResult で行う
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CrawlConfig, SourceEntry } from '../lib/config.ts';
import { JAPAN_TIMEZONE } from '../lib/constants.ts';
import { readHistoryFiles, readSeriesFiles } from '../lib/data.ts';
import { addDays, todayIn, weekdayJa } from '../lib/dates.ts';
import { findOfficialEntry, isBlockedUrl, type OfficialDomainEntry } from '../lib/domains.ts';
import { seriesSchema, type Series } from '../lib/schema.ts';
import { validateSeries, validateSeriesSet, slugify, type Issue } from '../lib/validate.ts';
import { estimateInputTokens, MAX_INPUT_TOKENS, type ExtractDocument, type Extractor, type ExtractResult } from './ai.ts';
import { EMPTY_TEXT_LENGTH, htmlToContent, pdfPageCount, sha256 } from './content.ts';
import { DISCOVERY_NOTE, EXTRACTOR_VERSION, type ExtractedSeries, type Extraction, type KnownSeriesInfo } from './extraction.ts';
import { errorMessage, FetchError, type FetchedDocument } from './fetcher.ts';
import { buildNewSeries, decideChange, findMatch, fingerprint, mergeIntoExisting, type BundleContext } from './merge.ts';
import { normalizeExtraction, stripYears, type SeriesCandidate } from './normalize.ts';
import type { RenderPage } from './render.ts';
import { bundleState, loadState, monthUsage, saveState, type CrawlState } from './state.ts';

export interface DocumentFetcher {
  fetch(url: string): Promise<FetchedDocument>;
}

export type CrawlMode = 'auto' | 'all' | 'window';

export interface CrawlOptions {
  dataDir: string;
  now: Date;
  config: CrawlConfig;
  sources: readonly SourceEntry[];
  blockedDomains: readonly string[];
  officialEntries: readonly OfficialDomainEntry[];
  fetcher: DocumentFetcher;
  /** JavaScript で描画するページ用。無ければ描画しない */
  render?: RenderPage | null;
  /** null なら AI を呼ばない（取得と差分判定だけ確かめる） */
  extractor: Extractor | null;
  mode: CrawlMode;
  /** true なら、内容が変わっていないページも AI で読み直す */
  force?: boolean;
  /** 指定したシリーズ（id）だけを巡回する */
  only?: readonly string[] | null;
  /** 取り込まれずに閉じられた要確認 PR（シリーズ id と閉じた日時）。閉じたあとは今のデータのまま確認を続ける */
  closedReviews?: readonly { seriesId: string; closedAt: string }[];
  log?: (line: string) => void;
}

export interface ReviewProposal {
  seriesId: string;
  kind: 'new' | 'update';
  reasons: string[];
  changes: string[];
  previous: Series | null;
  proposed: Series;
  sourceUrls: string[];
  model: string;
}

export interface IssueReport {
  /** 同じ件の Issue を見分けるための題名（すでに開いていればコメントを足す） */
  title: string;
  body: string;
}

export interface PendingCandidate {
  file: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  venue: SeriesCandidate['venue'];
  officialPageUrl: string | null;
  foundOn: string[];
  reason: string;
}

export interface CrawlStats {
  bundles: number;
  documentsFetched: number;
  unchanged: number;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  created: number;
  updated: number;
  checked: number;
  failures: number;
}

export interface CrawlResult {
  /** 実行上限や致命的なエラーで止まらず、最後まで動いたか */
  ok: boolean;
  stoppedReason: string | null;
  mode: 'all' | 'window';
  dryRun: boolean;
  /** 書き込むシリーズ（新規・更新・確認日時の更新） */
  writes: Series[];
  pending: PendingCandidate[];
  reviews: ReviewProposal[];
  issues: IssueReport[];
  /** 公開した変更の説明（コミットとまとめに書く） */
  published: { seriesId: string; kind: 'new' | 'update'; changes: string[] }[];
  /** 新しい内容で公開したため、閉じてよい要確認 PR（シリーズ id） */
  supersededReviews: string[];
  /** 取得・抽出に失敗したページと理由 */
  failures: { kind: '取得' | '抽出'; url: string; error: string }[];
  notes: string[];
  stats: CrawlStats;
  state: CrawlState;
}

interface Bundle {
  key: string;
  urls: string[];
  /** このまとまりを自分の公式ページとするシリーズ */
  seriesIds: Set<string>;
  /** sources.yaml の項目（一覧ページ・発見用カレンダー） */
  source: SourceEntry | null;
  discovery: boolean;
}

type LoadedDocument =
  | { ok: true; url: string; finalUrl: string; kind: 'html'; markdown: string; links: string[]; hash: string }
  | { ok: true; url: string; finalUrl: string; kind: 'pdf'; bytes: Uint8Array; hash: string }
  | { ok: true; url: string; finalUrl: string; kind: 'image'; bytes: Uint8Array; mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'; hash: string }
  | { ok: false; url: string; error: string; /** 時間をおけば読める見込みがあるか（robots.txt・禁止ドメイン・ボット確認は false） */ retryable: boolean };

/** 同じページの抽出・取得の失敗がこの回数続いたら Issue にする */
const FAILURE_ISSUE_THRESHOLD = 3;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

class StopCrawl extends Error {}

function bundleKey(urls: readonly string[]): string {
  return [...urls].sort().join(' ');
}

/** シリーズの公式ページとスケジュール（公式ドメインで、禁止ドメインでないものだけ） */
export function seriesBundleUrls(s: Series, officialEntries: readonly OfficialDomainEntry[], blockedDomains: readonly string[]): string[] {
  const urls = [s.officialUrl, s.scheduleUrl].filter(
    (u): u is string => u !== null && !isBlockedUrl(u, blockedDomains) && findOfficialEntry(u, officialEntries) !== null,
  );
  return [...new Set(urls)];
}

/** 巡回するシリーズ。全件の日は終わっていないシリーズすべて、それ以外は開催 windowDays 日前〜開催中 */
export function selectSeries(all: readonly Series[], mode: 'all' | 'window', today: string, windowDays: number): Series[] {
  return all.filter((s) => s.endDate >= today && (mode === 'all' || today >= addDays(s.startDate, -windowDays)));
}

function tourHintOf(source: SourceEntry | null): string | null {
  if (!source) return null;
  return ({ wsop: 'WSOP', wpt: 'WPT', pokerstarslive: 'EPT', apt: 'APT', triton: 'Triton' } as Record<string, string>)[source.id] ?? null;
}

/** 抽出を分けて読んだとき、同じシリーズをまとめる */
/** AI に渡す、本文以外の材料 */
interface AiAsk {
  known: KnownSeriesInfo[];
  pageNote: string | undefined;
}

/** 本文を、なるべく行の区切りで半分に分ける */
export function splitInHalf(text: string): [string, string] {
  const mid = Math.floor(text.length / 2);
  const newline = text.indexOf('\n', mid);
  const at = newline !== -1 && newline - mid < text.length / 4 ? newline : mid;
  return [text.slice(0, at), text.slice(at)];
}

/** 出力が上限で切れたとき、この長さ以上の本文なら分けて読み直す */
const MIN_SPLIT_CHARS = 6_000;

export function combineExtractions(parts: readonly Extraction[]): Extraction {
  const out: ExtractedSeries[] = [];
  for (const part of parts) {
    for (const s of part.series) {
      const key = (x: ExtractedSeries) => x.knownSeriesId || slugify(stripYears(x.name));
      const same = out.find((o) => key(o) === key(s));
      if (!same) {
        out.push({ ...s, events: [...s.events] });
        continue;
      }
      for (const field of ['officialPageUrl', 'scheduleUrl', 'startDate', 'endDate', 'venueName', 'city', 'cityJa', 'country', 'timezone', 'currency'] as const) {
        if (same[field] === '') same[field] = s[field];
      }
      if (s.startDate && s.startDate < same.startDate) same.startDate = s.startDate;
      if (s.endDate && s.endDate > same.endDate) same.endDate = s.endDate;
      same.events.push(...s.events);
    }
  }
  return { series: out };
}

export async function runCrawl(opts: CrawlOptions): Promise<CrawlResult> {
  const log = opts.log ?? (() => {});
  const nowIso = opts.now.toISOString();
  const today = todayIn(JAPAN_TIMEZONE, opts.now);
  const month = today.slice(0, 7);
  const { config } = opts;
  const state = loadState(opts.dataDir);
  // 月曜（日本時間）と、まだ一度も最後まで巡回できていないときは全シリーズ
  const mode: 'all' | 'window' = opts.mode === 'auto' ? (weekdayJa(today) === '月' || state.lastSuccessAt === null ? 'all' : 'window') : opts.mode;
  const ruleCtx = { blockedDomains: opts.blockedDomains, officialEntries: opts.officialEntries, today };

  const seriesById = new Map<string, Series>();
  for (const { file, raw } of readSeriesFiles(opts.dataDir)) {
    const parsed = seriesSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`${file} の形が正しくありません（npm run validate で確かめてください）`);
    seriesById.set(parsed.data.id, parsed.data);
  }
  const knownLineages = new Set<string>([...seriesById.values()].map((s) => s.lineage));
  for (const { raw } of readHistoryFiles(opts.dataDir)) {
    for (const r of Array.isArray(raw) ? raw : [raw]) {
      if (r && typeof r === 'object' && typeof (r as { lineage?: unknown }).lineage === 'string') knownLineages.add((r as { lineage: string }).lineage);
    }
  }

  const result: CrawlResult = {
    ok: true,
    stoppedReason: null,
    mode,
    dryRun: opts.extractor === null,
    writes: [],
    pending: [],
    reviews: [],
    issues: [],
    published: [],
    supersededReviews: [],
    failures: [],
    notes: [],
    stats: { bundles: 0, documentsFetched: 0, unchanged: 0, aiCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, created: 0, updated: 0, checked: 0, failures: 0 },
    state,
  };
  const writes = new Map<string, Series>();
  const usage = monthUsage(state, month);

  // 要確認 PR の後始末: 取り込まれた（main の内容が提案と一致した）提案と、閉じられた提案を外す
  for (const [id, review] of Object.entries(state.reviews)) {
    const current = seriesById.get(id);
    const closed = opts.closedReviews?.find((r) => r.seriesId === id && r.closedAt > review.proposedAt);
    if (current && fingerprint(current) === review.hash) {
      delete state.reviews[id];
      result.notes.push(`要確認 PR が取り込まれました: ${id}`);
    } else if (closed) {
      delete state.reviews[id];
      result.notes.push(`要確認 PR が閉じられたため、今のデータのまま確認を続けます: ${id}`);
    } else if (!current && review.kind === 'update') {
      delete state.reviews[id];
    }
  }
  /** 要確認 PR の返事を待っているシリーズは、確認日時も書き換えない（PR と main の同じ行がぶつからないように） */
  const awaitingReview = (id: string) => state.reviews[id] !== undefined;

  // ---- 巡回するまとまり（シリーズの公式ページ → 公式の一覧ページ → 発見用カレンダーの順）----
  const queue: Bundle[] = [];
  const queued = new Map<string, Bundle>();
  const coveredUrls = new Set<string>();
  const addBundle = (urls: string[], init: Partial<Pick<Bundle, 'source' | 'discovery'>> & { seriesId?: string }): void => {
    const key = bundleKey(urls);
    let b = queued.get(key);
    if (!b) {
      b = { key, urls, seriesIds: new Set(), source: init.source ?? null, discovery: init.discovery ?? false };
      queued.set(key, b);
      queue.push(b);
    }
    if (init.seriesId) b.seriesIds.add(init.seriesId);
    for (const u of urls) coveredUrls.add(u);
  };
  const sourceOfUrl = (url: string) => {
    const entry = findOfficialEntry(url, opts.officialEntries);
    return entry ? (opts.sources.find((s) => s.id === entry.id) ?? null) : null;
  };

  const only = opts.only?.length ? new Set(opts.only) : null;
  const targets = only ? [...seriesById.values()].filter((s) => only.has(s.id)) : selectSeries([...seriesById.values()], mode, today, config.windowDays);
  for (const id of only ?? []) if (!seriesById.has(id)) result.notes.push(`指定されたシリーズが見つかりません: ${id}`);
  for (const s of [...targets].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const urls = seriesBundleUrls(s, opts.officialEntries, opts.blockedDomains);
    if (urls.length === 0) {
      result.notes.push(`取得できる公式ページがありません: ${s.id}（${s.officialUrl}）`);
      continue;
    }
    addBundle(urls, { seriesId: s.id, source: sourceOfUrl(urls[0]!) });
  }
  if (mode === 'all' && !only) {
    for (const source of opts.sources) {
      if (source.kind !== 'official') continue;
      for (const url of source.schedulePages ?? []) if (!coveredUrls.has(url)) addBundle([url], { source });
    }
    for (const source of opts.sources) if (source.kind === 'discovery') addBundle([source.url], { source, discovery: true });
  }
  log(`巡回: ${mode === 'all' ? '全シリーズ' : `開催${config.windowDays}日前〜開催中のシリーズ`}、${queue.length}件のまとまり`);

  // ---- 取得 ----
  const browserPages = new Set(opts.sources.flatMap((s) => s.browserPages ?? []));
  const docCache = new Map<string, LoadedDocument>();
  const loadDocument = async (url: string): Promise<LoadedDocument> => {
    const cached = docCache.get(url);
    if (cached) return cached;
    if (result.stats.documentsFetched >= config.limits.pagesPerRun) {
      throw new StopCrawl(`1回の実行で取得するページの上限（${config.limits.pagesPerRun}件）に達しました`);
    }
    result.stats.documentsFetched++;
    let doc: LoadedDocument;
    try {
      const fetched = await opts.fetcher.fetch(url);
      if (fetched.kind === 'html') {
        let content = htmlToContent(new TextDecoder().decode(fetched.bytes), fetched.finalUrl, opts.blockedDomains);
        const mustRender = browserPages.has(url) || browserPages.has(fetched.finalUrl);
        if ((content.textLength < EMPTY_TEXT_LENGTH || mustRender) && opts.render) {
          log(`  ${mustRender ? 'JavaScript で描画するページ' : '本文が空'}のため、ブラウザで開きます: ${url}`);
          content = htmlToContent(await opts.render(fetched.finalUrl), fetched.finalUrl, opts.blockedDomains);
        }
        doc =
          content.textLength < EMPTY_TEXT_LENGTH
            ? { ok: false, url, error: `本文が空でした: ${fetched.finalUrl}`, retryable: true }
            : { ok: true, url, finalUrl: fetched.finalUrl, kind: 'html', markdown: content.markdown, links: content.links, hash: sha256(content.markdown) };
      } else if (fetched.kind === 'pdf') {
        doc = { ok: true, url, finalUrl: fetched.finalUrl, kind: 'pdf', bytes: fetched.bytes, hash: sha256(fetched.bytes) };
      } else if (fetched.kind === 'image' && (IMAGE_TYPES as readonly string[]).includes(fetched.contentType)) {
        doc = {
          ok: true,
          url,
          finalUrl: fetched.finalUrl,
          kind: 'image',
          bytes: fetched.bytes,
          mediaType: fetched.contentType as (typeof IMAGE_TYPES)[number],
          hash: sha256(fetched.bytes),
        };
      } else {
        doc = { ok: false, url, error: `HTML・PDF・画像ではありません（${fetched.contentType || '種類不明'}）: ${fetched.finalUrl}`, retryable: false };
      }
    } catch (error) {
      if (error instanceof StopCrawl) throw error;
      doc = { ok: false, url, error: errorMessage(error), retryable: error instanceof FetchError ? error.retryable : true };
    }
    if (doc.ok) {
      const prev = state.pages[url];
      state.pages[url] = { hash: doc.hash, fetchedAt: nowIso, changedAt: prev && prev.hash === doc.hash ? prev.changedAt : nowIso };
    }
    docCache.set(url, doc);
    return doc;
  };

  const markChecked = (id: string) => {
    const s = seriesById.get(id);
    if (!s || awaitingReview(id)) return;
    const next = { ...s, lastCheckedAt: nowIso };
    seriesById.set(id, next);
    writes.set(id, next);
    result.stats.checked++;
  };

  const addIssue = (title: string, body: string) => {
    if (!result.issues.some((i) => i.title === title)) result.issues.push({ title, body });
  };

  const recordFailure = (bundle: Bundle, kind: '取得' | '抽出', error: string, hash: string | null = null) => {
    const bs = bundleState(state, bundle.key);
    bs.failures++;
    bs.lastError = error;
    if (kind === '抽出') bs.failedHash = hash;
    result.stats.failures++;
    result.failures.push({ kind, url: bundle.urls[0]!, error });
    log(`  ${kind}に失敗: ${error}`);
    // 3回目で知らせ、そのあとも続くときは7回ごとに知らせ直す（毎日同じ Issue にコメントしない）
    if (bs.failures === FAILURE_ISSUE_THRESHOLD || (bs.failures > FAILURE_ISSUE_THRESHOLD && (bs.failures - FAILURE_ISSUE_THRESHOLD) % 7 === 0)) {
      const names = [...bundle.seriesIds].map((id) => seriesById.get(id)?.name ?? id);
      addIssue(
        `巡回: ${kind}の失敗が続いています（${bundle.urls[0]}）`,
        [
          `同じページの${kind}に ${bs.failures} 回続けて失敗しました。前回のデータをそのまま表示しています（最終確認日時は更新していません）。`,
          '',
          `- ページ: ${bundle.urls.join('、')}`,
          ...(names.length ? [`- シリーズ: ${names.join('、')}`] : []),
          `- 最後のエラー: ${error}`,
          '',
          'ページの URL が変わっていないか、公式サイトで確かめてください。URL が変わっていれば、data/series の officialUrl・scheduleUrl か config/sources.yaml を直します。',
        ].join('\n'),
      );
    }
  };

  const callAi = async (documents: ExtractDocument[], ask: AiAsk, model: string): Promise<ExtractResult> => {
    if (result.stats.aiCalls >= config.limits.aiCallsPerRun) {
      throw new StopCrawl(`1回の実行での AI 呼び出しの上限（${config.limits.aiCallsPerRun}回）に達しました`);
    }
    if (usage.costUsd >= config.limits.monthlyCostUsd) {
      throw new StopCrawl(`今月の AI 費用が上限（$${config.limits.monthlyCostUsd}）に達しました（記録上 $${usage.costUsd.toFixed(2)}）`);
    }
    result.stats.aiCalls++;
    usage.aiCalls++;
    const res = await opts.extractor!.extract({ today, documents, known: ask.known, pageNote: ask.pageNote }, model);
    result.stats.inputTokens += res.usage.inputTokens;
    result.stats.outputTokens += res.usage.outputTokens;
    result.stats.costUsd += res.usage.costUsd;
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    usage.costUsd = Math.round((usage.costUsd + res.usage.costUsd) * 1e6) / 1e6;
    log(`  AI（${res.model}）: ${res.ok ? `${res.data.series.length}件のシリーズ` : `失敗（${res.error}）`}、入力 ${res.usage.inputTokens}・出力 ${res.usage.outputTokens} トークン`);
    if (!res.ok && res.fatal) throw new StopCrawl(`AI を呼び出せません: ${res.error}`);
    return res;
  };

  /**
   * 出力が上限で切れたら（シリーズがとても多い一覧・カレンダー）、本文を半分に分けて同じモデルで読み直す（2段まで）。
   * 本文1つだけのときに限る（PDF などと一緒のときは、分けると同じ内容を2回読むことになる）
   */
  const callAiSplitting = async (documents: ExtractDocument[], ask: AiAsk, model: string, depth = 0): Promise<ExtractResult> => {
    const res = await callAi(documents, ask, model);
    const doc = documents[0];
    if (res.ok || !res.truncated || depth >= 2 || documents.length !== 1 || !doc || doc.kind !== 'markdown' || doc.text.length < MIN_SPLIT_CHARS) return res;
    log('  出力が上限で切れたため、本文を2つに分けて読み直します');
    const [first, second] = splitInHalf(doc.text);
    // 後半にもページの題名を付ける（どのシリーズの話か分かるように）
    const title = doc.text.startsWith('# ') ? doc.text.slice(0, doc.text.indexOf('\n') + 1) : '';
    const parts: Extraction[] = [];
    for (const text of [first, `${title}\n（前半は別に読みました）\n\n${second}`]) {
      const sub = await callAiSplitting([{ ...doc, text }], ask, model, depth + 1);
      if (!sub.ok) return sub;
      parts.push(sub.data);
    }
    return { ok: true, model, data: combineExtractions(parts), usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } };
  };

  /** 長い本文は分けて読み、結果をまとめる（Haiku 5.5 は10万トークン以下だと安い） */
  const extractWith = async (documents: ExtractDocument[], ask: AiAsk, model: string): Promise<ExtractResult> => {
    if (estimateInputTokens(documents, pdfPageCount) <= MAX_INPUT_TOKENS) return callAiSplitting(documents, ask, model);
    const groups: ExtractDocument[][] = documents.filter((d) => d.kind !== 'markdown').map((d) => [d]);
    const chunkChars = Math.floor((MAX_INPUT_TOKENS - 5_000) * 2.5);
    for (const d of documents) {
      if (d.kind !== 'markdown') continue;
      for (let i = 0; i < d.text.length; i += chunkChars) groups.push([{ ...d, text: d.text.slice(i, i + chunkChars) }]);
    }
    log(`  本文が長いため ${groups.length} 回に分けて読みます`);
    const parts: Extraction[] = [];
    let last: ExtractResult | null = null;
    for (const g of groups) {
      last = await callAiSplitting(g, ask, model);
      if (!last.ok) return last;
      parts.push(last.data);
    }
    return { ok: true, model, data: combineExtractions(parts), usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } };
  };

  interface Proposal {
    prev: Series | null;
    next: Series;
    issues: Issue[];
  }
  interface Evaluation {
    proposals: Proposal[];
    pending: PendingCandidate[];
    /** 候補の公式ページ（この実行のうちに読みに行く） */
    follow: string[];
    matchedIds: Set<string>;
    notes: string[];
    hasErrors: boolean;
  }

  const validateProposal = (next: Series): Issue[] => {
    const file = `data/series/${next.id}.json`;
    const parsed = seriesSchema.safeParse(next);
    if (!parsed.success) {
      return parsed.error.issues.map((i) => ({ level: 'error' as const, file, path: i.path.map(String).join('.'), message: i.message }));
    }
    const others = [...seriesById.values()].filter((s) => s.id !== next.id).map((series) => ({ file: `data/series/${series.id}.json`, series }));
    return [...validateSeries(parsed.data, file, ruleCtx), ...validateSeriesSet([...others, { file, series: parsed.data }]).filter((i) => i.file === file)];
  };

  const evaluate = (data: Extraction, bundle: Bundle, docs: Extract<LoadedDocument, { ok: true }>[]): Evaluation => {
    const links = new Set(docs.flatMap((d) => (d.kind === 'html' ? d.links : [])));
    const documentUrls = docs.map((d) => d.url);
    const normalized = normalizeExtraction(data, { documentUrls, links, blockedDomains: opts.blockedDomains, officialEntries: opts.officialEntries });
    const htmlDoc = docs.find((d) => d.kind === 'html');
    const ctx: BundleContext = {
      now: nowIso,
      documentUrls,
      finalUrls: docs.map((d) => d.finalUrl),
      primaryUrl: (htmlDoc ?? docs[0]!).url,
      pdfUrl: docs.find((d) => d.kind === 'pdf')?.url ?? null,
      imageOnly: !docs.some((d) => d.kind === 'html' || d.kind === 'pdf'),
      tourHint: tourHintOf(bundle.source),
      listPage: normalized.candidates.length > 1,
    };
    const ev: Evaluation = { proposals: [], pending: [], follow: [], matchedIds: new Set(), notes: [...normalized.notes], hasErrors: false };
    const ids = new Set(seriesById.keys());
    for (const c of normalized.candidates) {
      const match = findMatch(c, [...seriesById.values()]);
      if (match) {
        if (ev.matchedIds.has(match.id)) {
          ev.notes.push(`同じシリーズが2回出てきたため、2回目を除外: ${c.name}`);
          continue;
        }
        ev.matchedIds.add(match.id);
        const own = bundle.seriesIds.has(match.id);
        // 自分の公式ページが別にあるシリーズは、そちらで更新する。ただし、このページにそのシリーズのイベントが
        // 載っていて、まだイベントが無いシリーズか、自分のページの取得・抽出が失敗しているシリーズなら、このページで更新する
        // （例: WPT の公式サイトが読めない LA Poker Classic を、会場の Commerce Casino のページで更新する）
        const ownFailing = (() => {
          const urls = seriesBundleUrls(match, opts.officialEntries, opts.blockedDomains);
          return urls.length === 0 || (state.bundles[bundleKey(urls)]?.failures ?? 0) > 0;
        })();
        const rehome = c.events.length > 0 && (match.events.length === 0 || ownFailing);
        if (bundle.discovery || (!own && !rehome)) continue;
        const merged = mergeIntoExisting(match, c, ctx);
        ev.notes.push(...merged.dropped.map((d) => `${match.name}: ${d}`));
        const issues = validateProposal(merged.series);
        ev.proposals.push({ prev: match, next: merged.series, issues });
        continue;
      }
      const end = c.endDate ?? c.startDate;
      if (end !== null && end < today) continue; // 終わったシリーズは登録しない
      // 候補の公式ページへのリンクがあれば、そのページを読んで登録する（発見用カレンダーの情報だけでは公開しない）
      const followable = c.officialPageUrl !== null && !documentUrls.includes(c.officialPageUrl) ? c.officialPageUrl : null;
      if (bundle.discovery) {
        if (followable) ev.follow.push(followable);
        else ev.pending.push(pendingOf(c, documentUrls, '発見用カレンダーで見つかった候補。公式ページが見つかっていません'));
        continue;
      }
      const built = buildNewSeries(c, ctx, ids, [...knownLineages]);
      if (!built.ok) {
        if (followable) ev.follow.push(followable);
        else ev.pending.push(pendingOf(c, documentUrls, built.reason));
        continue;
      }
      ids.add(built.series.id);
      ev.notes.push(...built.dropped.map((d) => `${built.series.name}: ${d}`));
      ev.proposals.push({ prev: null, next: built.series, issues: validateProposal(built.series) });
    }
    ev.hasErrors = ev.proposals.some((p) => p.issues.some((i) => i.level === 'error'));
    return ev;
  };

  /**
   * 照合用に AI に見せる登録済みのシリーズ。会場の公式サイトにツアーの大会が載ることもあるので、
   * 開催前のシリーズはすべて見せる（このまとまりのシリーズ → 同じ情報源・ツアー → そのほかの順）
   */
  const knownFor = (bundle: Bundle): KnownSeriesInfo[] => {
    const tour = tourHintOf(bundle.source);
    const rank = (s: Series) =>
      bundle.seriesIds.has(s.id) ? 0 : (bundle.source && sourceOfUrl(s.officialUrl)?.id === bundle.source.id) || (tour && s.tour === tour) ? 1 : 2;
    return [...seriesById.values()]
      .filter((s) => bundle.seriesIds.has(s.id) || s.endDate >= addDays(today, -30))
      .sort((a, b) => rank(a) - rank(b) || a.startDate.localeCompare(b.startDate))
      .slice(0, 150)
      .map((s) => ({ id: s.id, name: s.name, startDate: s.startDate, endDate: s.endDate, city: s.venue.city, currency: s.currency }));
  };

  const processBundle = async (bundle: Bundle) => {
    result.stats.bundles++;
    log(`- ${bundle.urls.join(' ＋ ')}${bundle.seriesIds.size ? `（${[...bundle.seriesIds].join('、')}）` : bundle.discovery ? '（発見用）' : '（一覧）'}`);
    const docs: Extract<LoadedDocument, { ok: true }>[] = [];
    for (const [i, url] of bundle.urls.entries()) {
      const doc = await loadDocument(url);
      if (!doc.ok) {
        // 2つ目以降の文書（スケジュールの PDF など）が、robots.txt などの決まりで読めないときは、それを使わずに進める
        if (i > 0 && docs.length > 0 && !doc.retryable) {
          log(`  ${url} は使わずに進めます（${doc.error}）`);
          result.notes.push(`読めない文書を使わずに進めました: ${doc.error}`);
          continue;
        }
        recordFailure(bundle, '取得', doc.error);
        return;
      }
      docs.push(doc);
    }
    log(
      `  取得: ${docs
        .map((d) => (d.kind === 'html' ? `HTML ${d.markdown.length.toLocaleString('en-US')}字` : d.kind === 'pdf' ? `PDF ${pdfPageCount(d.bytes)}ページ` : '画像'))
        .join('、')}`,
    );
    const bs = bundleState(state, bundle.key);
    const hash = sha256(`v${EXTRACTOR_VERSION}\n${docs.map((d) => `${d.url} ${d.hash}`).join('\n')}`);
    if (!opts.force && bs.extractedHash === hash) {
      result.stats.unchanged++;
      bs.failures = 0;
      bs.lastError = null;
      for (const id of bundle.seriesIds) markChecked(id);
      log('  変化なし（AI は呼ばない）');
      return;
    }
    if (!opts.extractor) {
      log('  変化あり（AI を呼ばない実行のため、ここまで）');
      return;
    }
    if (!opts.force && bs.failedHash === hash && bs.failures >= FAILURE_ISSUE_THRESHOLD) {
      // 同じ内容で抽出の失敗が続いている（Issue で知らせ済み）。費用を抑えるため、ページが変わるまで読まない
      log('  同じ内容で抽出の失敗が続いているため、ページが変わるまで AI で読みません');
      result.notes.push(`抽出の失敗が続いているため、ページが変わるまで読みません: ${bundle.urls[0]}`);
      return;
    }

    const documents: ExtractDocument[] = docs.map((d) =>
      d.kind === 'html'
        ? { url: d.url, kind: 'markdown', text: d.markdown }
        : d.kind === 'pdf'
          ? { url: d.url, kind: 'pdf', bytes: d.bytes }
          : { url: d.url, kind: 'image', bytes: d.bytes, mediaType: d.mediaType },
    );
    // 発見用カレンダーには、収録の対象とイベントを読まないことを添える
    const ask: AiAsk = { known: knownFor(bundle), pageNote: bundle.discovery ? DISCOVERY_NOTE : undefined };
    let res = await extractWith(documents, ask, config.extractModel);
    let ev = res.ok ? evaluate(res.data, bundle, docs) : null;
    // 検証に落ちたら（抽出自体の失敗を含む）、別のモデルで1回だけやり直す。
    // ただし出力が上限で切れた失敗は、別のモデルでも同じように切れる（費用だけかかる）ため、やり直さない
    const truncated = !res.ok && res.truncated === true;
    if ((ev === null || ev.hasErrors) && !truncated && config.retryModel !== config.extractModel) {
      log(`  ${ev === null ? '抽出に失敗' : '検証に落ちた'}ため、${config.retryModel} でやり直します`);
      const retry = await extractWith(documents, ask, config.retryModel);
      if (retry.ok) {
        res = retry;
        ev = evaluate(retry.data, bundle, docs);
      } else if (ev === null) {
        res = retry;
      }
    }
    if (ev === null) {
      recordFailure(bundle, '抽出', res.ok ? '不明なエラー' : res.error, hash);
      return;
    }
    const model = res.model;
    result.notes.push(...ev.notes);
    result.pending.push(...ev.pending);
    for (const url of ev.follow) {
      if (coveredUrls.has(url) || isBlockedUrl(url, opts.blockedDomains)) continue;
      log(`  候補の公式ページを読みます: ${url}`);
      addBundle([url], { source: sourceOfUrl(url) });
    }

    for (const p of ev.proposals) {
      const decision = decideChange(p.prev, p.next, p.issues);
      if (decision.kind === 'same') {
        if (awaitingReview(p.next.id)) continue;
        seriesById.set(p.next.id, p.next);
        writes.set(p.next.id, p.next);
        result.stats.checked++;
        continue;
      }
      if (decision.reviewReasons.length === 0) {
        seriesById.set(p.next.id, p.next);
        writes.set(p.next.id, p.next);
        knownLineages.add(p.next.lineage);
        if (awaitingReview(p.next.id)) {
          // 新しい内容で公開したので、前の要確認 PR は閉じる（publish 側で閉じる）
          delete state.reviews[p.next.id];
          result.supersededReviews.push(p.next.id);
        }
        if (p.prev && p.prev.officialUrl !== p.next.officialUrl) {
          // 公式ページが変わったシリーズは、古いページのまとまりから外す
          for (const b of queue) b.seriesIds.delete(p.next.id);
        }
        result.published.push({ seriesId: p.next.id, kind: decision.kind, changes: decision.changes });
        if (decision.kind === 'new') result.stats.created++;
        else result.stats.updated++;
        log(`  ${decision.kind === 'new' ? '新規' : '更新'}: ${p.next.id}`);
        // 新しく分かった公式ページ（シリーズ専用ページ・スケジュール）は、この実行のうちに読む
        const urls = seriesBundleUrls(p.next, opts.officialEntries, opts.blockedDomains);
        if (urls.length && bundleKey(urls) !== bundle.key) addBundle(urls, { seriesId: p.next.id, source: sourceOfUrl(urls[0]!) });
        continue;
      }
      result.reviews.push({
        seriesId: p.next.id,
        kind: decision.kind,
        reasons: decision.reviewReasons,
        changes: decision.changes,
        previous: p.prev,
        proposed: p.next,
        sourceUrls: docs.map((d) => d.url),
        model,
      });
      const proposedHash = fingerprint(p.next);
      if (state.reviews[p.next.id]?.hash !== proposedHash) {
        state.reviews[p.next.id] = { hash: proposedHash, kind: decision.kind, proposedAt: nowIso, bundle: bundle.key };
      }
      log(`  要確認: ${p.next.id}（${decision.reviewReasons.join(' / ')}）`);
    }

    // 自分の公式ページから消えた、まだ終わっていないシリーズ（ルール8）
    for (const id of bundle.seriesIds) {
      const s = seriesById.get(id);
      if (!s || ev.matchedIds.has(id) || s.endDate < today) continue;
      addIssue(
        `巡回: 公式ページからシリーズが見つかりません（${s.name}）`,
        [
          `公式ページを読み直したところ、「${s.name}」（${s.startDate}〜${s.endDate}）が見つかりませんでした。`,
          '中止・延期・ページの移動のどれかの可能性があります。サイトには前回のデータを出したままにしています（最終確認日時は更新していません）。',
          '',
          `- 読んだページ: ${bundle.urls.join('、')}`,
          `- データ: data/series/${s.id}.json`,
          '',
          '公式サイトで確かめて、中止・延期なら status を直してください。ページが移動していれば officialUrl を直します。',
        ].join('\n'),
      );
    }

    bs.extractedHash = hash;
    bs.extractedAt = nowIso;
    bs.failures = 0;
    bs.lastError = null;
    bs.failedHash = null;
  };

  try {
    for (let i = 0; i < queue.length; i++) await processBundle(queue[i]!);
  } catch (error) {
    if (!(error instanceof StopCrawl)) throw error;
    result.ok = false;
    result.stoppedReason = error.message;
    log(`止めました: ${error.message}`);
    addIssue(
      '巡回: 実行を途中で止めました',
      [
        `理由: ${error.message}`,
        '',
        `止めるまでに、取得 ${result.stats.documentsFetched} 件、AI 呼び出し ${result.stats.aiCalls} 回（約 $${result.stats.costUsd.toFixed(3)}）を行いました。止めた時点までの結果は反映しています。`,
        '上限は config/site.yaml の crawl.limits で決めています。想定どおりの量なら上限を見直し、そうでなければ同じページを何度も読んでいないか確かめてください。',
      ].join('\n'),
    );
  }

  result.writes = [...writes.values()].sort((a, b) => a.id.localeCompare(b.id));
  const pendingByFile = new Map(result.pending.map((p) => [p.file, p]));
  result.pending = [...pendingByFile.values()];
  if (result.ok && !result.dryRun) state.lastSuccessAt = nowIso;
  state.runs.push({
    startedAt: nowIso,
    finishedAt: new Date().toISOString(),
    mode,
    ok: result.ok,
    pagesFetched: result.stats.documentsFetched,
    aiCalls: result.stats.aiCalls,
    inputTokens: result.stats.inputTokens,
    outputTokens: result.stats.outputTokens,
    costUsd: Math.round(result.stats.costUsd * 1e6) / 1e6,
    created: result.stats.created,
    updated: result.stats.updated,
    reviews: result.reviews.length,
    failures: result.stats.failures,
    note: result.stoppedReason,
  });
  return result;
}

function pendingOf(c: SeriesCandidate, foundOn: string[], reason: string): PendingCandidate {
  const year = (c.startDate ?? c.endDate ?? '').slice(0, 4);
  const stem = slugify(stripYears(c.name)) || 'series';
  return {
    file: `${stem}${year ? `-${year}` : ''}.json`,
    name: c.name,
    startDate: c.startDate,
    endDate: c.endDate,
    venue: c.venue,
    officialPageUrl: c.officialPageUrl,
    foundOn,
    reason,
  };
}

function writeJson(file: string, value: unknown): void {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** 保留の候補を消すまでの日数（会期が終わってから・会期が分からなければ最後に見つけてから） */
const PENDING_KEEP_DAYS = 30;

/** 公開してよい変更・保留の候補・巡回の記録をファイルに書く（要確認の変更は書かない） */
export function writeCrawlResult(dataDir: string, result: CrawlResult, now: Date): void {
  if (result.dryRun) return;
  const seriesDir = join(dataDir, 'series');
  mkdirSync(seriesDir, { recursive: true });
  for (const s of result.writes) writeJson(join(seriesDir, `${s.id}.json`), s);
  const pendingDir = join(dataDir, '_pending');
  if (result.pending.length) {
    mkdirSync(pendingDir, { recursive: true });
    for (const p of result.pending) {
      const file = join(pendingDir, p.file);
      const prev = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { firstFoundAt?: string }) : null;
      const { file: _f, ...body } = p;
      writeJson(file, { ...body, firstFoundAt: prev?.firstFoundAt ?? now.toISOString(), lastFoundAt: now.toISOString() });
    }
  }
  // 終わった候補・長く見つからない候補は消す（自動で作った、公開していないファイルだけ）
  if (existsSync(pendingDir)) {
    const limit = addDays(todayIn(JAPAN_TIMEZONE, now), -PENDING_KEEP_DAYS);
    for (const name of readdirSync(pendingDir).filter((f) => f.endsWith('.json'))) {
      const file = join(pendingDir, name);
      const p = JSON.parse(readFileSync(file, 'utf8')) as { endDate?: string | null; startDate?: string | null; lastFoundAt?: string };
      const end = p.endDate ?? p.startDate ?? (p.lastFoundAt ? todayIn(JAPAN_TIMEZONE, new Date(p.lastFoundAt)) : null);
      if (end !== null && end < limit) rmSync(file);
    }
  }
  saveState(dataDir, result.state);
}
