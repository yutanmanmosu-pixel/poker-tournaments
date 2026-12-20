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
});
export type SiteConfig = z.infer<typeof siteConfigSchema>;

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
  schedulePages: z.array(z.url()).optional(),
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
