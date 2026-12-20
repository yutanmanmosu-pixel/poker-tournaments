// npm run crawl:publish: scripts/crawl.ts の結果（manifest.json）を GitHub に出す。crawl.yml で、データ検証とテストのあとに動かす
// 1. data/ の変更（公開してよい変更・確認日時・巡回の記録）を main にコミットして push する
// 2. 要確認の変更ごとに crawl/review/<シリーズid> ブランチを main から作り直し、PR を作る
//    （同じ PR が開いていればコメントを足す。前と同じ提案なら何もしない）
// 3. 新しい内容で公開したシリーズの、古い要確認 PR を閉じる
// 4. Issue を作る（同じ題名の Issue が開いていればコメントを足す）
// Actions が PR を作れない設定（Settings → Actions → General）のときは、PR の代わりに Issue で知らせる。
// git と gh（GH_TOKEN）が要る
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CrawlManifest, ManifestReview } from '../src/crawl/report.ts';

const manifestFile = process.argv[2] ?? process.env.CRAWL_MANIFEST;
if (!manifestFile) throw new Error('manifest.json の場所を引数で渡してください');
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as CrawlManifest;

const work = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'crawl-publish-'));
const report: string[] = [];
let failed = false;

function run(cmd: string, args: readonly string[], cwd?: string): string {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function tryRun(cmd: string, args: readonly string[], cwd?: string): string | null {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
}

function textFile(name: string, text: string): string {
  const file = join(work, name);
  writeFileSync(file, `${text}\n`);
  return file;
}

function step(label: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    failed = true;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${label}に失敗しました: ${message}`);
    report.push(`- ${label}に失敗しました（ログを確かめてください）`);
  }
}

const repoUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}` : null;

if (manifest.dryRun) {
  console.log('取得の確認だけの実行なので、GitHub には何も出しません');
  process.exit(0);
}

// 1. main へのコミット
step('main へのコミット', () => {
  if (!run('git', ['status', '--porcelain', '--', 'data'])) {
    report.push('- data/ に変更はありませんでした');
    return;
  }
  run('git', ['add', '--all', '--', 'data']);
  run('git', ['commit', '--quiet', '-F', textFile('commit-message.txt', manifest.commitMessage)]);
  run('git', ['pull', '--quiet', '--rebase', 'origin', 'main']);
  run('git', ['push', '--quiet', 'origin', 'HEAD:main']);
  report.push(`- main にコミットしました（${run('git', ['rev-parse', '--short', 'HEAD'])}）: ${manifest.commitMessage.split('\n')[0]}`);
});

interface PullRequest {
  number: number;
  headRefName: string;
  url: string;
}
const openPrs = (): PullRequest[] => JSON.parse(run('gh', ['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'number,headRefName,url'])) as PullRequest[];

/** 前回と同じ提案（ブランチのファイルがすべて同じ）なら true */
function sameAsBranch(review: ManifestReview): boolean {
  if (!tryRun('git', ['ls-remote', '--exit-code', '--heads', 'origin', review.branch])) return false;
  if (tryRun('git', ['fetch', '--quiet', 'origin', `+refs/heads/${review.branch}:refs/remotes/origin/${review.branch}`]) === null) return false;
  return review.files.every((f) => tryRun('git', ['show', `origin/${review.branch}:${f.path}`]) === f.content.trimEnd());
}

function pushReviewBranch(review: ManifestReview): boolean {
  const dir = join(work, `review-${review.seriesId}`);
  run('git', ['worktree', 'add', '--quiet', '--force', '-B', review.branch, dir, 'origin/main']);
  try {
    for (const f of review.files) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true });
      writeFileSync(join(dir, f.path), f.content);
    }
    run('git', ['add', '--all', '--', ...review.files.map((f) => f.path)], dir);
    if (!run('git', ['status', '--porcelain'], dir)) return false; // main がすでに同じ内容
    run('git', ['commit', '--quiet', '-F', textFile(`review-${review.seriesId}.txt`, review.commitMessage)], dir);
    run('git', ['push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${review.branch}`], dir);
    return true;
  } finally {
    run('git', ['worktree', 'remove', '--force', dir]);
  }
}

// 2. 要確認 PR
if (manifest.reviews.length) {
  step('main の取得', () => run('git', ['fetch', '--quiet', 'origin', 'main']));
}
for (const review of manifest.reviews) {
  step(`要確認 PR（${review.seriesId}）`, () => {
    if (sameAsBranch(review)) {
      report.push(`- 要確認 ${review.seriesId}: 前回と同じ提案のため、そのままにしました`);
      return;
    }
    if (!pushReviewBranch(review)) {
      report.push(`- 要確認 ${review.seriesId}: main がすでに同じ内容でした`);
      return;
    }
    const bodyFile = textFile(`review-${review.seriesId}.md`, review.body);
    const existing = openPrs().find((p) => p.headRefName === review.branch);
    if (existing) {
      run('gh', ['pr', 'comment', String(existing.number), '--body-file', textFile(`review-${review.seriesId}-update.md`, `新しい提案に置き換えました。\n\n${review.body}`)]);
      report.push(`- 要確認 PR を更新しました: ${existing.url}`);
      return;
    }
    const created = tryRun('gh', ['pr', 'create', '--base', 'main', '--head', review.branch, '--title', review.title, '--body-file', bodyFile]);
    if (created) {
      report.push(`- 要確認 PR を作りました: ${created}`);
      return;
    }
    // Actions が PR を作れない設定のとき。ブランチは出してあるので、Issue から PR を作れる
    const compare = repoUrl ? `${repoUrl}/compare/main...${review.branch}?expand=1` : review.branch;
    manifest.issues.push({
      title: review.title,
      body: [
        'GitHub Actions が PR を作れない設定のため、Issue で知らせています（Settings → Actions → General の「Allow GitHub Actions to create and approve pull requests」で変えられます）。',
        `変更案はブランチ ${review.branch} にあります。PR を作るときはこちら: ${compare}`,
        '',
        review.body,
      ].join('\n'),
    });
  });
}

// 3. 古くなった要確認 PR を閉じる
if (manifest.supersededReviews.length) {
  step('古い要確認 PR を閉じる', () => {
    const prs = openPrs();
    for (const s of manifest.supersededReviews) {
      const pr = prs.find((p) => p.headRefName === s.branch);
      if (!pr) continue;
      run('gh', ['pr', 'close', String(pr.number), '--comment', s.comment, '--delete-branch']);
      report.push(`- 古くなった要確認 PR を閉じました: ${pr.url}`);
    }
  });
}

// 4. Issue
if (manifest.issues.length) {
  step('Issue', () => {
    const open = JSON.parse(run('gh', ['issue', 'list', '--state', 'open', '--limit', '200', '--json', 'number,title,url'])) as {
      number: number;
      title: string;
      url: string;
    }[];
    manifest.issues.forEach((issue, i) => {
      const bodyFile = textFile(`issue-${i}.md`, issue.body);
      const hit = open.find((o) => o.title === issue.title);
      if (hit) {
        run('gh', ['issue', 'comment', String(hit.number), '--body-file', bodyFile]);
        report.push(`- Issue にコメントしました: ${hit.url}`);
      } else {
        report.push(`- Issue を作りました: ${run('gh', ['issue', 'create', '--title', issue.title, '--body-file', bodyFile])}`);
      }
    });
  });
}

const summary = ['### GitHub への反映', ...(report.length ? report : ['- 出すものはありませんでした'])].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${summary}\n`);
if (failed) process.exitCode = 1;
