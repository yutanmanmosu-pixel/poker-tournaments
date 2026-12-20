// 収録データ（data/）と E2E 用の架空データ（tests/fixtures/data）が検証ルールを満たすか
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBlockedDomains, loadSiteConfig, loadSources, officialDomainEntries } from '../../src/lib/config.ts';
import { loadFx, readSeriesFiles, usedCurrencies } from '../../src/lib/data.ts';
import { seriesSchema, type Series } from '../../src/lib/schema.ts';
import { validateSeries, validateSeriesSet, type Issue } from '../../src/lib/validate.ts';

function validateDir(dataDir: string, configRoot: string) {
  const ctx = {
    blockedDomains: loadBlockedDomains(configRoot),
    officialEntries: officialDomainEntries(loadSources(configRoot)),
    today: '2026-12-20',
  };
  const issues: Issue[] = [];
  const parsed: { file: string; series: Series }[] = [];
  for (const { file, raw } of readSeriesFiles(dataDir)) {
    const result = seriesSchema.safeParse(raw);
    if (!result.success) {
      issues.push({ level: 'error', file, path: '', message: result.error.message });
      continue;
    }
    parsed.push({ file, series: result.data });
    issues.push(...validateSeries(result.data, file, ctx));
  }
  issues.push(...validateSeriesSet(parsed));
  return { series: parsed.map((p) => p.series), issues };
}

describe('data/（収録データ）', () => {
  const { series, issues } = validateDir(resolve('data'), resolve('.'));

  it('検証ルールでエラーも注意も出ない', () => {
    expect(issues.map((i) => `${i.file} ${i.path}: ${i.message}`)).toEqual([]);
  });

  it('7章のサンプル10シリーズが入っていて、日本国内の大会は無い', () => {
    expect(series).toHaveLength(10);
    expect(series.some((s) => s.venue.country === 'JP')).toBe(false);
  });

  it('金額のあるイベントにはすべて出典がある', () => {
    for (const s of series) {
      for (const e of s.events) {
        if (e.buyIn !== null || e.guarantee !== null) expect(e.sourceUrl).toMatch(/^https:\/\//);
      }
    }
  });

  it('為替レートは、データに出てくる通貨をすべて含む', () => {
    const fx = loadFx(resolve('data'));
    const used = usedCurrencies(resolve('data'));
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((c) => fx.jpyPerUnit[c] === undefined)).toEqual([]);
  });

  it('公開前チェックが終わるまで noindex にしている', () => {
    expect(loadSiteConfig().noindex).toBe(true);
  });
});

describe('tests/fixtures（E2E 用の架空データ）', () => {
  it('架空の設定で検証ルールを満たす', () => {
    const { series, issues } = validateDir(resolve('tests/fixtures/data'), resolve('tests/fixtures'));
    expect(issues.map((i) => `${i.file} ${i.path}: ${i.message}`)).toEqual([]);
    expect(series.length).toBeGreaterThan(0);
  });
});
