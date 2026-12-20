// npm run fx:update: Frankfurter v2 から、データに出てくる通貨の最新レートを取り、data/fx.json を更新する
// （毎日 .github/workflows/fx.yml で動かす）。
// - 取得や検査に失敗したら、fx.json は書き換えずに終了コード 1 で終わる（サイトは直前のレートのまま）
// - 前回から大きく変わった通貨や、取れなかった通貨があれば、書き換えずに「要確認」で終わる（Issue は fx.yml が作る）
// - FX_ACCEPT_LARGE_CHANGE=1 のときは、それもそのまま反映する（人が確認したあとの手動実行で使う）
// GitHub Actions では、結果を GITHUB_OUTPUT（status / date / issue_title / issue_prefix / issue_body_file）と実行結果の画面に書く
import { appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSiteConfig } from '../src/lib/config.ts';
import { JAPAN_TIMEZONE } from '../src/lib/constants.ts';
import { fxFilePath, usedCurrencies } from '../src/lib/data.ts';
import { todayIn } from '../src/lib/dates.ts';
import { HELD_ISSUE_TITLE, runFxUpdate, summaryMarkdown } from '../src/lib/fx-update.ts';

const site = loadSiteConfig();
const userAgent = `poker-tournaments-fx/1.0${site.url ? ` (+${new URL('/about', site.url).href})` : ''}`;

const result = await runFxUpdate({
  file: fxFilePath(),
  currencies: usedCurrencies(),
  today: todayIn(JAPAN_TIMEZONE, Date.now()),
  acceptLargeChange: process.env.FX_ACCEPT_LARGE_CHANGE === '1',
  userAgent,
});

const summary = summaryMarkdown(result);
console.log(summary);

const outputs = [`status=${result.status}`];
if (result.status === 'updated' || result.status === 'held') outputs.push(`date=${result.next.date}`);
if (result.status === 'held') {
  const bodyFile = join(process.env.RUNNER_TEMP ?? tmpdir(), 'fx-issue.md');
  writeFileSync(bodyFile, `${summary}\n`);
  outputs.push(`issue_title=${HELD_ISSUE_TITLE}（${result.next.date}）`, `issue_prefix=${HELD_ISSUE_TITLE}`, `issue_body_file=${bodyFile}`);
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs.map((line) => `${line}\n`).join(''));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
if (result.status === 'error') process.exitCode = 1;
