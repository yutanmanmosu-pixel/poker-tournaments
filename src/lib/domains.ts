// URL のドメイン判定。禁止ドメイン（SPEC.md 8章）と公式ドメイン（7章）の両方に使う

/** URL からホスト名（小文字、末尾のドットなし）を取り出す。URL でなければ null */
export function hostnameOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

/** ドメインの書き方をそろえる（小文字、前後のドットや www. を除く） */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
}

/**
 * ホスト名がドメインそのものか、そのサブドメインか。
 * ドット区切りで比べるので、pokerstars.com は pokerstarslive.com に当たらない
 */
export function hostMatchesDomain(hostname: string, domain: string): boolean {
  const d = normalizeDomain(domain);
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return d !== '' && (h === d || h.endsWith(`.${d}`));
}

export function urlMatchesAnyDomain(url: string, domains: readonly string[]): boolean {
  const h = hostnameOf(url);
  return h !== null && domains.some((d) => hostMatchesDomain(h, d));
}

export function isBlockedUrl(url: string, blockedDomains: readonly string[]): boolean {
  return urlMatchesAnyDomain(url, blockedDomains);
}

/** 公式の情報源（sources.yaml の kind: official）をドメイン判定用にまとめたもの */
export interface OfficialDomainEntry {
  id: string;
  domains: string[];
  /** false なら公式でも画面ではリンクにしない（例: 日本からオンライン運営会社へ転送されるサイト） */
  linkable: boolean;
  /** リンクにしないとき、画面に出す理由 */
  unlinkedMessage: string | null;
}

export function findOfficialEntry(url: string, entries: readonly OfficialDomainEntry[]): OfficialDomainEntry | null {
  const h = hostnameOf(url);
  if (h === null) return null;
  return entries.find((e) => e.domains.some((d) => hostMatchesDomain(h, d))) ?? null;
}

/** 画面にリンクとして出してよい URL か（公式ドメインで、リンク可で、禁止ドメインでない） */
export function isLinkableOfficialUrl(
  url: string,
  entries: readonly OfficialDomainEntry[],
  blockedDomains: readonly string[],
): boolean {
  if (isBlockedUrl(url, blockedDomains)) return false;
  const entry = findOfficialEntry(url, entries);
  return entry !== null && entry.linkable;
}
