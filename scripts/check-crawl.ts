// fx.yml から毎日呼ぶ: 大会情報の巡回（crawl.yml）が最後に最後まで動いた日が8日以上前なら、Issue の中身を書き出す（SPEC.md 5章）。
// 巡回の記録（data/_meta/state.json）がまだ無いときは何もしない。
// GitHub Actions では GITHUB_OUTPUT に stale（true / false）と、Issue の題名・題名の先頭・本文のファイルを書く
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, stateFilePath } from '../src/crawl/state.ts';
import { JAPAN_TIMEZONE } from '../src/lib/constants.ts';
import { dataDir } from '../src/lib/data.ts';
import { diffDays, todayIn } from '../src/lib/dates.ts';

const STALE_DAYS = 8;
const ISSUE_PREFIX = '大会情報の巡回が止まっています';

const dir = dataDir();
const outputs: string[] = [];
if (!existsSync(stateFilePath(dir))) {
  console.log('巡回の記録がまだないため、確かめません');
  outputs.push('stale=false');
} else {
  const state = loadState(dir);
  // 一度も最後まで動いていないときは、最初の実行の日から数える
  const last = state.lastSuccessAt ?? state.runs[0]?.startedAt ?? null;
  const today = todayIn(JAPAN_TIMEZONE, Date.now());
  const lastDay = last ? todayIn(JAPAN_TIMEZONE, new Date(last)) : null;
  const days = lastDay ? diffDays(lastDay, today) : null;
  if (days === null || days < STALE_DAYS) {
    console.log(`巡回は動いています（最後に最後まで動いた日: ${lastDay ?? 'なし'}）`);
    outputs.push('stale=false');
  } else {
    const lastRun = state.runs.at(-1);
    const body = [
      `大会情報の巡回（crawl.yml）が、${days}日間最後まで動いていません（最後に最後まで動いた日: ${lastDay}、日本時間）。サイトの大会情報が古くなっている可能性があります。`,
      '',
      ...(lastRun
        ? [`最後の実行: ${lastRun.startedAt}（${lastRun.ok ? '成功' : '途中で停止'}${lastRun.note ? `: ${lastRun.note}` : ''}）`, '']
        : []),
      '確かめること:',
      '1. リポジトリの Actions →「大会情報の巡回」で、最近の実行が失敗していないか',
      '2. ワークフローが止まっていないか（止まっていれば「Enable workflow」で再開）',
      '3. Anthropic の API キー（Secrets の ANTHROPIC_API_KEY）が有効で、残高と利用上限が足りているか',
      '4. 「巡回: 実行を途中で止めました」の Issue が開いていないか（実行上限は config/site.yaml の crawl.limits）',
    ].join('\n');
    const bodyFile = join(process.env.RUNNER_TEMP ?? tmpdir(), 'crawl-stale-issue.md');
    writeFileSync(bodyFile, `${body}\n`);
    console.log(body);
    outputs.push('stale=true', `issue_title=${ISSUE_PREFIX}（最後に成功: ${lastDay}）`, `issue_prefix=${ISSUE_PREFIX}`, `issue_body_file=${bodyFile}`);
  }
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs.map((line) => `${line}\n`).join(''));
