// npm run crawl: 公式サイトを巡回して大会データを更新する（SPEC.md 5章。毎日 .github/workflows/crawl.yml で動かす）
//   --mode auto|all|window  auto（既定）は月曜（日本時間）と初回だけ全シリーズ、ほかの日は開催30日前〜開催中のシリーズ
//   --dry-run               ページの取得と差分判定だけ行う。AI は呼ばず、ファイルも書き換えない（URL の確認用）
//   --force                 内容が変わっていないページも AI で読み直す
//   --only id1,id2          指定したシリーズだけを巡回する
// 公開してよい変更は data/ に書く。要確認 PR と Issue の中身は、$CRAWL_OUT_DIR/manifest.json に書き、
// scripts/crawl-publish.ts が GitHub に出す。AI には ANTHROPIC_API_KEY が要る
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadBlockedDomains, loadSiteConfig, loadSources, officialDomainEntries } from '../src/lib/config.ts';
import { JAPAN_TIMEZONE } from '../src/lib/constants.ts';
import { dataDir } from '../src/lib/data.ts';
import { todayIn } from '../src/lib/dates.ts';
import { ClaudeExtractor } from '../src/crawl/ai.ts';
import { Fetcher } from '../src/crawl/fetcher.ts';
import { annotations, buildManifest, summaryMarkdown } from '../src/crawl/report.ts';
import { BrowserRenderer } from '../src/crawl/render.ts';
import { runCrawl, writeCrawlResult, type CrawlMode } from '../src/crawl/run.ts';

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'auto' },
    'dry-run': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    only: { type: 'string', default: '' },
  },
});

const mode = values.mode as CrawlMode;
if (!['auto', 'all', 'window'].includes(mode)) throw new Error(`--mode は auto・all・window のどれかにしてください（${values.mode}）`);
const dryRun = values['dry-run'];

const site = loadSiteConfig();
if (!site.crawl) throw new Error('config/site.yaml に crawl の設定がありません');
if (!site.url) throw new Error('config/site.yaml に url がありません（巡回の User-Agent に連絡先として入れます）');
if (!dryRun && !process.env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY がありません。GitHub の Secrets に登録するか、--dry-run で取得だけを確かめてください');
}
const sources = loadSources();
const blockedDomains = loadBlockedDomains();
const userAgent = `poker-tournaments-crawler/1.0 (+${new URL('/about', site.url).href})`;

const fetcher = new Fetcher({ userAgent, blockedDomains });
const renderer = process.env.CRAWL_BROWSER === '0' ? null : new BrowserRenderer(fetcher, blockedDomains);

// 閉じられた要確認 PR（crawl.yml が gh で調べて渡す）
const closedReviewsFile = process.env.CRAWL_CLOSED_REVIEWS_FILE;
const closedReviews =
  closedReviewsFile && existsSync(closedReviewsFile)
    ? (JSON.parse(readFileSync(closedReviewsFile, 'utf8')) as { seriesId: string; closedAt: string }[])
    : [];

const now = new Date();
const dir = dataDir();
try {
  const result = await runCrawl({
    dataDir: dir,
    now,
    config: site.crawl,
    sources,
    blockedDomains,
    officialEntries: officialDomainEntries(sources),
    fetcher,
    render: renderer?.render ?? null,
    extractor: dryRun ? null : new ClaudeExtractor(site.crawl),
    mode,
    force: values.force,
    only: values.only ? values.only.split(',').map((s) => s.trim()).filter(Boolean) : null,
    closedReviews,
    log: (line) => console.log(line),
  });
  writeCrawlResult(dir, result, now);

  const today = todayIn(JAPAN_TIMEZONE, now);
  const summary = summaryMarkdown(result, today);
  console.log(`\n${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    // 実行結果の画面の注釈（ログインしなくても読める）にも、要点を出しておく
    for (const line of annotations(result)) console.log(line);
  }

  const outDir = process.env.CRAWL_OUT_DIR || join(process.env.RUNNER_TEMP ?? tmpdir(), 'crawl');
  mkdirSync(outDir, { recursive: true });
  const manifestFile = join(outDir, 'manifest.json');
  writeFileSync(manifestFile, `${JSON.stringify(buildManifest(result, today, site.url), null, 2)}\n`);
  console.log(`\n結果: ${manifestFile}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `manifest=${manifestFile}\n`);
} finally {
  await renderer?.close();
}
