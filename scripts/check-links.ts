// ビルド後のリンク検査（SPEC.md 8章）。`node scripts/check-links.ts dist`
// 1. 出力したすべてのテキストファイルに、禁止ドメインの URL が1件でもあれば失敗させる
// 2. 画面のリンク（<a href>）が、公式ドメインか site.yaml の extraLinkDomains だけかを確かめる
// 3. 外部リンクは新しいタブで開き、rel="noopener" を付けているかを確かめる（SPEC.md 3章）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { loadBlockedDomains, loadSiteConfig, loadSources, officialDomainEntries } from '../src/lib/config.ts';
import { hostMatchesDomain, hostnameOf, isBlockedUrl } from '../src/lib/domains.ts';

const dir = process.argv[2] ?? 'dist';
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.xml', '.txt', '.ics', '.webmanifest', '.svg']);

function* walk(path: string): Generator<string> {
  for (const name of readdirSync(path)) {
    const p = join(path, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

const blocked = loadBlockedDomains();
const site = loadSiteConfig();
const official = officialDomainEntries(loadSources());
const formHosts = [site.errorReportForm?.url, site.contactUrl].flatMap((u) => (u ? [hostnameOf(u) ?? ''] : []));
const linkDomains = [...official.filter((e) => e.linkable).flatMap((e) => e.domains), ...site.extraLinkDomains, ...formHosts].filter(
  Boolean,
);

const URL_PATTERN = /https?:\/\/[^\s"'<>()\\`]+/gi;
const ANCHOR_PATTERN = /<a\b[^>]*>/gi;
const problems: string[] = [];
let fileCount = 0;
let externalLinks = 0;

for (const file of walk(dir)) {
  if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
  fileCount++;
  const name = relative(process.cwd(), file);
  // JSON の中で「\/」とエスケープされた URL も拾う
  const text = readFileSync(file, 'utf8').replace(/\\\//g, '/');
  for (const match of decodeEntities(text).matchAll(URL_PATTERN)) {
    if (isBlockedUrl(match[0], blocked)) problems.push(`${name}: 禁止ドメインの URL があります: ${match[0]}`);
  }
  if (extname(file).toLowerCase() !== '.html') continue;
  for (const tag of text.matchAll(ANCHOR_PATTERN)) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0]);
    const url = decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '');
    if (!/^(?:https?:)?\/\//i.test(url)) continue;
    externalLinks++;
    const host = hostnameOf(url.startsWith('//') ? `https:${url}` : url);
    if (host === null || !linkDomains.some((d) => hostMatchesDomain(host, d))) {
      problems.push(`${name}: 公式・許可ドメイン以外へのリンクがあります: ${url}`);
    }
    if (!/\btarget\s*=\s*["']?_blank/i.test(tag[0]) || !/\brel\s*=\s*["'][^"']*\bnoopener\b/i.test(tag[0])) {
      problems.push(`${name}: 外部リンクに target="_blank" と rel="noopener" がありません: ${url}`);
    }
  }
}

if (problems.length > 0) {
  for (const p of problems) console.error(`エラー: ${p}`);
  console.error(`\nリンク検査に失敗しました（${problems.length}件）`);
  process.exit(1);
}
console.log(`リンク検査: ${fileCount}ファイル、外部リンク ${externalLinks}件。禁止ドメインと許可外のリンクはありません`);
