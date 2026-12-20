// 巡回の結果を、人が読む形（実行結果のまとめ・コミットメッセージ・要確認 PR・Issue）にする
import type { Series } from '../lib/schema.ts';
import type { CrawlResult, ReviewProposal } from './run.ts';

export interface ManifestFile {
  path: string;
  content: string;
}

export interface ManifestReview {
  seriesId: string;
  branch: string;
  title: string;
  body: string;
  commitMessage: string;
  files: ManifestFile[];
}

export interface CrawlManifest {
  ok: boolean;
  dryRun: boolean;
  stoppedReason: string | null;
  /** data/ の変更を main にコミットするときのメッセージ */
  commitMessage: string;
  reviews: ManifestReview[];
  /** 新しい内容で公開したため閉じる要確認 PR */
  supersededReviews: { seriesId: string; branch: string; comment: string }[];
  /** 題名が同じ Issue が開いていればコメントを足し、無ければ作る */
  issues: { title: string; body: string }[];
}

export const REVIEW_BRANCH_PREFIX = 'crawl/review/';

export function reviewBranch(seriesId: string): string {
  return `${REVIEW_BRANCH_PREFIX}${seriesId}`;
}

function usd(value: number): string {
  return `$${value < 0.01 ? value.toFixed(4) : value.toFixed(2)}`;
}

function num(value: number): string {
  return value.toLocaleString('en-US');
}

export function seriesJson(series: Series): string {
  return `${JSON.stringify(series, null, 2)}\n`;
}

function overviewRows(series: Series): string[] {
  return [
    '| 項目 | 内容 |',
    '|---|---|',
    `| 名前 | ${series.name} |`,
    `| 会期 | ${series.startDate}〜${series.endDate} |`,
    `| 会場 | ${series.venue.name}（${series.venue.city}、${series.venue.country}） |`,
    `| 状態 | ${series.status} |`,
    `| イベント | ${series.events.length}件 |`,
    `| 公式ページ | ${series.officialUrl} |`,
    `| スケジュール | ${series.scheduleUrl ?? '—'} |`,
  ];
}

export function reviewBody(review: ReviewProposal): string {
  return [
    '巡回で見つかった変更のうち、決まり（SPEC.md 4章の検証ルール）により自動では公開しなかったものです。サイトは前の内容のままです。',
    '',
    '## 公開しなかった理由',
    ...review.reasons.map((r) => `- ${r}`),
    '',
    '## 変更点',
    ...(review.changes.length ? review.changes.map((c) => (c.startsWith('- ') ? `  ${c}` : `- ${c}`)) : ['- （細かな更新のみ）']),
    '',
    '## 提案の内容',
    ...overviewRows(review.proposed),
    '',
    '## 読んだページ',
    ...review.sourceUrls.map((u) => `- ${u}`),
    '',
    '## 確かめ方',
    '1. 上の「読んだページ」を開き、変更点が公式の情報と合っているか確かめます',
    '2. 合っていれば「Merge pull request」で取り込みます。次の巡回で確認済みになり、サイトに出ます',
    '3. 違っていれば、この PR を閉じます。次の巡回から、今のデータのまま確認を続けます（公式ページが変わったら読み直します）',
    '',
    `読み取りに使ったモデル: ${review.model}`,
  ].join('\n');
}

export function buildManifest(result: CrawlResult, today: string, _siteUrl: string | null): CrawlManifest {
  const changed = result.published.length;
  const commitLines: string[] = [];
  for (const p of result.published) {
    commitLines.push(`- ${p.seriesId}（${p.kind === 'new' ? '新規' : '更新'}）`);
    for (const c of p.changes.slice(0, 6)) commitLines.push(`  ${c.startsWith('- ') ? c : `- ${c}`}`);
  }
  if (result.pending.length) commitLines.push(`- 公開前の候補（data/_pending/）: ${result.pending.length}件`);
  if (result.reviews.length) commitLines.push(`- 要確認 PR にした変更: ${result.reviews.length}件`);
  const title = changed ? `大会情報を更新（${today}）` : `大会情報の確認日時を更新（${today}）`;
  return {
    ok: result.ok,
    dryRun: result.dryRun,
    stoppedReason: result.stoppedReason,
    commitMessage: commitLines.length ? `${title}\n\n${commitLines.join('\n')}` : title,
    reviews: result.reviews.map((r) => ({
      seriesId: r.seriesId,
      branch: reviewBranch(r.seriesId),
      title: `要確認: ${r.proposed.name}（${r.kind === 'new' ? '新規' : '変更'}）`,
      body: reviewBody(r),
      commitMessage: `要確認: ${r.proposed.name} の${r.kind === 'new' ? '新規登録' : '変更'}案（${today}）`,
      files: [{ path: `data/series/${r.seriesId}.json`, content: seriesJson(r.proposed) }],
    })),
    supersededReviews: result.supersededReviews.map((id) => ({
      seriesId: id,
      branch: reviewBranch(id),
      comment: `公式ページが更新され、新しい内容を自動で公開しました（${today}）。この提案は古くなったため閉じます。`,
    })),
    issues: result.issues,
  };
}

export function summaryMarkdown(result: CrawlResult, today: string): string {
  const s = result.stats;
  const lines = [
    `## 大会情報の巡回（${today}・${result.mode === 'all' ? '全シリーズ' : '開催が近いシリーズ'}${result.dryRun ? '・取得の確認だけ' : ''}）`,
    '',
    '| 項目 | 結果 |',
    '|---|---|',
    `| 読んだまとまり | ${s.bundles}件（うち変化なし ${s.unchanged}件。変化なしでは AI を呼んでいません） |`,
    `| 取得したページ | ${s.documentsFetched}件 |`,
    `| AI | ${s.aiCalls}回（入力 ${num(s.inputTokens)}・出力 ${num(s.outputTokens)} トークン、約 ${usd(s.costUsd)}） |`,
    `| 公開 | 新規 ${s.created}件・更新 ${s.updated}件・確認のみ ${s.checked}件 |`,
    `| 要確認 PR | ${result.reviews.length}件 |`,
    `| 公開前の候補（_pending） | ${result.pending.length}件 |`,
    `| 失敗 | ${s.failures}件 |`,
  ];
  if (result.stoppedReason) lines.push('', `**途中で止めました**: ${result.stoppedReason}`);
  if (result.published.length) {
    lines.push('', '### 公開した変更');
    for (const p of result.published) {
      lines.push(`- **${p.seriesId}**（${p.kind === 'new' ? '新規' : '更新'}）`);
      for (const c of p.changes.slice(0, 12)) lines.push(`  ${c.startsWith('- ') ? `  ${c}` : `- ${c}`}`);
    }
  }
  if (result.reviews.length) {
    lines.push('', '### 要確認（PR にします）');
    for (const r of result.reviews) lines.push(`- **${r.seriesId}**: ${r.reasons.join(' / ')}`);
  }
  if (result.pending.length) {
    lines.push('', '### 公開前の候補（data/_pending/）');
    for (const p of result.pending.slice(0, 30)) lines.push(`- ${p.name}（${p.startDate ?? '?'}〜${p.endDate ?? '?'}）: ${p.reason}`);
    if (result.pending.length > 30) lines.push(`- ほか ${result.pending.length - 30}件`);
  }
  if (result.issues.length) {
    lines.push('', '### Issue で知らせること');
    for (const i of result.issues) lines.push(`- ${i.title}`);
  }
  if (result.notes.length) {
    lines.push('', '### メモ');
    for (const n of result.notes.slice(0, 40)) lines.push(`- ${n}`);
    if (result.notes.length > 40) lines.push(`- ほか ${result.notes.length - 40}件`);
  }
  return lines.join('\n');
}

/** GitHub Actions の注釈（::notice:: など）の本文に使えない文字を置き換える */
function escapeAnnotation(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** 実行結果の画面に出す注釈。1つのステップで出せる数に限りがあるので、失敗は9件までにする */
export function annotations(result: CrawlResult): string[] {
  const s = result.stats;
  const lines = [
    `::notice title=大会情報の巡回::${escapeAnnotation(
      [
        `${result.mode === 'all' ? '全シリーズ' : '開催が近いシリーズ'}${result.dryRun ? '（取得の確認だけ）' : ''}`,
        `まとまり ${s.bundles}件（変化なし ${s.unchanged}件）、取得 ${s.documentsFetched}件、AI ${s.aiCalls}回（約 ${usd(s.costUsd)}）`,
        `新規 ${s.created}・更新 ${s.updated}・確認のみ ${s.checked}・要確認 ${result.reviews.length}・保留 ${result.pending.length}・失敗 ${s.failures}`,
        ...(result.stoppedReason ? [`止めた理由: ${result.stoppedReason}`] : []),
      ].join('\n'),
    )}`,
  ];
  for (const f of result.failures.slice(0, 9)) lines.push(`::warning title=${f.kind}に失敗::${escapeAnnotation(f.error)}`);
  return lines;
}
