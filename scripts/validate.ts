// npm run validate: config/ と data/ を検証する（SPEC.md 4章の検証ルール1〜7）。エラーが1件でもあれば失敗する
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { z } from 'zod';
import { loadBlockedDomains, loadSiteConfig, loadSources, officialDomainEntries } from '../src/lib/config.ts';
import { JAPAN_TIMEZONE } from '../src/lib/constants.ts';
import { dataDir, fxFilePath, readHistoryFiles, readSeriesFiles, type JsonFile } from '../src/lib/data.ts';
import { diffDays, todayIn } from '../src/lib/dates.ts';
import type { OfficialDomainEntry } from '../src/lib/domains.ts';
import { fxRatesSchema, pastResultSchema, seriesSchema, type Series } from '../src/lib/schema.ts';
import { validatePastResult, validateSeries, validateSeriesSet, type Issue } from '../src/lib/validate.ts';

const issues: Issue[] = [];
const cwd = process.cwd();
const rel = (file: string) => relative(cwd, file) || file;
const message = (e: unknown) => (e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e));

function tryLoad<T>(file: string, load: () => T, fallback: T): T {
  try {
    return load();
  } catch (e) {
    issues.push({ level: 'error', file, path: '', message: message(e) });
    return fallback;
  }
}

tryLoad('config/site.yaml', loadSiteConfig, null);
const blockedDomains = tryLoad('config/blocked-domains.yaml', loadBlockedDomains, [] as string[]);
const officialEntries = tryLoad('config/sources.yaml', () => officialDomainEntries(loadSources()), [] as OfficialDomainEntry[]);

const today = todayIn(JAPAN_TIMEZONE, Date.now());
const ctx = { blockedDomains, officialEntries, today };
const dir = dataDir();

function zodIssues(file: string, error: z.ZodError, prefix = ''): Issue[] {
  return error.issues.map((i) => ({
    level: 'error' as const,
    file,
    path: [prefix, ...i.path.map(String)].filter(Boolean).join('.'),
    message: i.message,
  }));
}

const seriesFiles = tryLoad(`${rel(dir)}/series`, () => readSeriesFiles(dir), [] as JsonFile[]);
const parsed: { file: string; series: Series }[] = [];
for (const { file, raw } of seriesFiles) {
  const result = seriesSchema.safeParse(raw);
  if (!result.success) {
    issues.push(...zodIssues(file, result.error));
    continue;
  }
  parsed.push({ file, series: result.data });
  issues.push(...validateSeries(result.data, file, ctx));
}
issues.push(...validateSeriesSet(parsed));

for (const { file, raw } of tryLoad(`${rel(dir)}/history`, () => readHistoryFiles(dir), [] as JsonFile[])) {
  const result = z.array(pastResultSchema).safeParse(raw);
  if (!result.success) {
    issues.push(...zodIssues(file, result.error));
    continue;
  }
  result.data.forEach((r, i) => issues.push(...validatePastResult(r, file, `[${i}]`, ctx)));
}

const fxFile = fxFilePath(dir);
if (!existsSync(fxFile)) {
  issues.push({ level: 'error', file: fxFile, path: '', message: '為替レートのファイルがありません（npm run fx:snapshot で作れます）' });
} else {
  const fx = tryLoad(fxFile, () => fxRatesSchema.parse(JSON.parse(readFileSync(fxFile, 'utf8'))), null);
  if (fx) {
    const age = diffDays(fx.date, today);
    if (age >= 8) issues.push({ level: 'warning', file: fxFile, path: 'date', message: `為替レートが${age}日前のものです` });
    const used = new Set(parsed.flatMap(({ series }) => [series.currency, ...series.events.map((e) => e.currency)]));
    for (const currency of used) {
      if (currency && currency !== 'JPY' && fx.jpyPerUnit[currency] === undefined) {
        issues.push({
          level: 'warning',
          file: fxFile,
          path: 'jpyPerUnit',
          message: `${currency} のレートがありません。画面では現地通貨だけを出し、円換算は「—」になります`,
        });
      }
    }
  }
}

const errors = issues.filter((i) => i.level === 'error');
const warnings = issues.filter((i) => i.level === 'warning');
for (const i of [...errors, ...warnings]) {
  const where = i.path ? `${rel(i.file)} の ${i.path}` : rel(i.file);
  console.log(`${i.level === 'error' ? 'エラー' : '注意  '}: ${where}: ${i.message}`);
}
console.log(`\nシリーズ ${parsed.length}件を検証しました。エラー ${errors.length}件、注意 ${warnings.length}件`);
process.exitCode = errors.length > 0 ? 1 : 0;
