// data/ の読み込み（ビルド時とスクリプトで使う）。E2E テストでは POKER_DATA_DIR で架空のデータに差し替える
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { fxRatesSchema, pastResultSchema, seriesSchema, type FxRates, type PastResult, type Series } from './schema.ts';

export function dataDir(): string {
  return resolve(process.env.POKER_DATA_DIR || 'data');
}

export interface JsonFile {
  file: string;
  raw: unknown;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file}: JSON として読めません（${(error as Error).message}）`);
  }
}

function readJsonDir(dir: string): JsonFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ file: join(dir, f), raw: readJson(join(dir, f)) }));
}

export function readSeriesFiles(dir = dataDir()): JsonFile[] {
  return readJsonDir(join(dir, 'series'));
}

export function readHistoryFiles(dir = dataDir()): JsonFile[] {
  return readJsonDir(join(dir, 'history'));
}

export function fxFilePath(dir = dataDir()): string {
  return join(dir, 'fx.json');
}

const seriesCache = new Map<string, Series[]>();

/** 全シリーズを読み、形を確かめて開始日順に並べる。形が正しくなければビルドを止める */
export function loadAllSeries(dir = dataDir()): Series[] {
  const cached = seriesCache.get(dir);
  if (cached) return cached;
  const series = readSeriesFiles(dir)
    .map(({ file, raw }) => {
      const result = seriesSchema.safeParse(raw);
      if (!result.success) {
        throw new Error(`${file}: データの形が正しくありません（npm run validate で詳しく確認できます）\n${z.prettifyError(result.error)}`);
      }
      return result.data;
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name));
  seriesCache.set(dir, series);
  return series;
}

export function loadFx(dir = dataDir()): FxRates {
  return fxRatesSchema.parse(readJson(fxFilePath(dir)));
}

export function loadHistory(dir = dataDir()): PastResult[] {
  return readHistoryFiles(dir).flatMap(({ raw }) => z.array(pastResultSchema).parse(raw));
}

/** データに出てくる通貨（円を除く、通貨コード順）。為替レートを取るのも、ページ下部に換算レートを出すのもこの通貨 */
export function usedCurrencies(dir = dataDir()): string[] {
  const codes = [
    ...loadAllSeries(dir).flatMap((s) => [s.currency, ...s.events.map((e) => e.currency)]),
    ...loadHistory(dir).map((r) => r.currency),
  ];
  return [...new Set(codes.filter((c): c is string => c !== null && c !== 'JPY'))].sort();
}
