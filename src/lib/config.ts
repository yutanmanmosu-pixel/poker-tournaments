// config/*.yaml の読み込み（ビルド時とスクリプトで使う。ブラウザには載せない）
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { REGIONS } from './constants.ts';
import { hostnameOf, normalizeDomain, type OfficialDomainEntry } from './domains.ts';

const siteConfigSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().min(1),
  url: z.url().nullable(),
  noindex: z.boolean(),
  errorReportForm: z
    .strictObject({
      url: z.url(),
      seriesNameEntry: z.string().min(1),
      pageUrlEntry: z.string().min(1),
    })
    .nullable(),
  contactUrl: z.url().nullable(),
  extraLinkDomains: z.array(z.string().min(1)).default([]),
  crawl: z
    .strictObject({
      extractModel: z.string().min(1),
      retryModel: z.string().min(1),
      models: z.record(
        z.string().min(1),
        z.strictObject({
          inputUsdPerMTok: z.number().nonnegative(),
          outputUsdPerMTok: z.number().nonnegative(),
          effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
          refusalFallback: z.boolean().default(false),
          /** 入力がこのトークン数を超えた呼び出しは、1回分すべてが longInput の料金になる（Haiku 5.5 など） */
          longInput: z
            .strictObject({ aboveTokens: z.int().positive(), inputUsdPerMTok: z.number().nonnegative(), outputUsdPerMTok: z.number().nonnegative() })
            .optional(),
        }),
      ),
      limits: z.strictObject({
        aiCallsPerRun: z.int().nonnegative(),
        webSearchesPerRun: z.int().nonnegative(),
        pagesPerRun: z.int().positive(),
        monthlyCostUsd: z.number().nonnegative(),
      }),
      windowDays: z.int().positive(),
    })
    .refine((c) => c.extractModel in c.models && c.retryModel in c.models, {
      message: 'models に extractModel と retryModel の設定を書いてください',
    })
    .optional(),
});
export type SiteConfig = z.infer<typeof siteConfigSchema>;
export type CrawlConfig = NonNullable<SiteConfig['crawl']>;

const sourceEntrySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['official', 'discovery']),
  url: z.url(),
  domains: z.array(z.string().min(1)).optional(),
  region: z.enum(REGIONS).nullable().optional(),
  linkable: z.boolean().optional(),
  unlinkedMessage: z.string().min(1).optional(),
  note: z.string().optional(),
  /** 新しいシリーズを探すスケジュール一覧のページ（月曜に読む） */
  schedulePages: z.array(z.url()).optional(),
  /** JavaScript で描画するため、ブラウザで開くページ（通常の取得では、メニューなどだけで本文が空になる） */
  browserPages: z.array(z.url()).optional(),
});
export type SourceEntry = z.infer<typeof sourceEntrySchema>;

function readYaml(root: string, relPath: string): unknown {
  return parse(readFileSync(join(root, relPath), 'utf8'));
}

/** config/ を置いている場所。E2E テストでは POKER_CONFIG_ROOT で架空の設定に差し替える */
export function configRoot(): string {
  return resolve(process.env.POKER_CONFIG_ROOT || '.');
}

export function loadSiteConfig(root = configRoot()): SiteConfig {
  return siteConfigSchema.parse(readYaml(root, 'config/site.yaml'));
}

export function loadSources(root = configRoot()): SourceEntry[] {
  return z.array(sourceEntrySchema).parse(readYaml(root, 'config/sources.yaml'));
}

export function loadBlockedDomains(root = configRoot()): string[] {
  return z
    .array(z.string().min(1))
    .parse(readYaml(root, 'config/blocked-domains.yaml'))
    .map(normalizeDomain);
}

/** 公式の情報源をドメイン判定用にする。domains が無ければ url のホスト名から先頭の www. を除いたもの */
export function officialDomainEntries(sources: readonly SourceEntry[]): OfficialDomainEntry[] {
  return sources
    .filter((s) => s.kind === 'official')
    .map((s) => ({
      id: s.id,
      domains: (s.domains ?? [(hostnameOf(s.url) ?? '').replace(/^www\./, '')]).map(normalizeDomain).filter(Boolean),
      linkable: s.linkable ?? true,
      unlinkedMessage: s.unlinkedMessage ?? null,
    }));
}
