import { describe, expect, it } from 'vitest';
import { loadBlockedDomains, loadSources, officialDomainEntries } from '../../src/lib/config.ts';
import { findOfficialEntry, hostMatchesDomain, isBlockedUrl, isLinkableOfficialUrl } from '../../src/lib/domains.ts';

const blocked = loadBlockedDomains();
const official = officialDomainEntries(loadSources());

describe('ドメインの判定', () => {
  it('ドット区切りで比べる（似た名前のドメインを取り違えない）', () => {
    expect(hostMatchesDomain('www.pokerstars.com', 'pokerstars.com')).toBe(true);
    expect(hostMatchesDomain('pokerstars.com', 'pokerstars.com')).toBe(true);
    expect(hostMatchesDomain('pokerstarslive.com', 'pokerstars.com')).toBe(false);
    expect(hostMatchesDomain('notpokerstars.com', 'pokerstars.com')).toBe(false);
  });

  it('禁止ドメイン（config/blocked-domains.yaml）の URL を見つける', () => {
    expect(isBlockedUrl('https://www.pokerstars.com/exit/', blocked)).toBe(true);
    expect(isBlockedUrl('https://ggpoker.com/', blocked)).toBe(true);
    expect(isBlockedUrl('https://www.natural8.com/promo', blocked)).toBe(true);
    expect(isBlockedUrl('https://www.pokerstarslive.com/ept/paris/', blocked)).toBe(false);
    expect(isBlockedUrl('https://www.wsop.com/', blocked)).toBe(false);
  });

  it('リンクにしてよい公式 URL を判定する', () => {
    expect(isLinkableOfficialUrl('https://www.theasianpokertour.com/series/', official, blocked)).toBe(true);
    expect(isLinkableOfficialUrl('https://tritonpokerseries.com/en-US/news', official, blocked)).toBe(true);
    // 日本からはオンラインの運営サイトへ転送されるので、公式でもリンクにしない
    expect(isLinkableOfficialUrl('https://www.pokerstarslive.com/ept/paris/', official, blocked)).toBe(false);
    expect(findOfficialEntry('https://www.pokerstarslive.com/ept/paris/', official)?.unlinkedMessage).toContain('リンクを載せていません');
    // 発見用の情報源（ニュース・大会カレンダー）はリンクにしない
    expect(isLinkableOfficialUrl('https://www.pokernews.com/news/', official, blocked)).toBe(false);
    expect(isLinkableOfficialUrl('https://somuchpoker.com/poker-calendar', official, blocked)).toBe(false);
  });
});
