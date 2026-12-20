// 保存前の検証ルール（SPEC.md 4章の1〜7）。ルール8（大きな変化は要確認PR）は巡回（フェーズ3）で扱う
import { REGION_LABELS } from './constants.ts';
import { addDays, addMonths } from './dates.ts';
import { findOfficialEntry, isBlockedUrl, type OfficialDomainEntry } from './domains.ts';
import { regionOfCountry } from './regions.ts';
import type { PastResult, Series } from './schema.ts';

export interface Issue {
  level: 'error' | 'warning';
  file: string;
  path: string;
  message: string;
}

export interface RuleContext {
  blockedDomains: readonly string[];
  officialEntries: readonly OfficialDomainEntry[];
  /** 「2年以上先」の判定に使う今日の日付（日本時間、YYYY-MM-DD） */
  today: string;
}

const ONLINE = /\bonline\b/i;

let currencyCodes: Set<string> | null = null;

export function isIsoCurrency(code: string): boolean {
  currencyCodes ??= new Set(Intl.supportedValuesOf('currency'));
  return currencyCodes.has(code);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** イベントの id は `${seriesId}--${eventNo（#を除く）}`。番号が無ければイベント名から作る（同じ名前が複数あるときは開始日を足す） */
export function expectedEventId(seriesId: string, eventNo: string | null, name: string): string {
  const key = eventNo ? slugify(eventNo.replace(/^#/, '')) : slugify(name);
  return `${seriesId}--${key}`;
}

function fileStem(file: string): string {
  const base = file.replace(/\\/g, '/').split('/').pop() ?? file;
  return base.replace(/\.json$/i, '');
}

export function validateSeries(series: Series, file: string, ctx: RuleContext): Issue[] {
  const issues: Issue[] = [];
  const error = (path: string, message: string) => issues.push({ level: 'error', file, path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warning', file, path, message });

  // ルール1: 日本国内の大会は収録しない
  if (series.venue.country === 'JP') error('venue.country', '日本国内で開催される大会は収録しません（ルール1）');

  // ルール2: オンライン開催は収録しない
  const onlineTargets: [string, string][] = [
    ['name', series.name],
    ['venue.name', series.venue.name],
    ['venue.city', series.venue.city],
  ];
  for (const [path, text] of onlineTargets) {
    if (ONLINE.test(text)) error(path, 'オンライン開催の大会は収録しません（ルール2）');
  }
  series.events.forEach((e, i) => {
    if (ONLINE.test(e.name)) error(`events[${i}].name`, 'オンラインのイベント・サテライトは収録しません（ルール2）');
  });

  // ルール3: 金額があるときは通貨が必須（そのほかの必須項目はスキーマで確かめる）
  const hasAmount = series.events.some((e) => e.buyIn !== null || e.guarantee !== null);
  if (hasAmount && series.currency === null) error('currency', '金額があるのに通貨（currency）がありません（ルール3）');

  // ルール4: 日付
  if (series.startDate > series.endDate) error('endDate', '終了日が開始日より前です（ルール4）');
  const earliest = addDays(series.startDate, -1);
  const latest = addDays(series.endDate, 1);
  series.events.forEach((e, i) => {
    const dates: [string, string][] = [
      [`events[${i}].startDate`, e.startDate],
      ...e.flights.map((f, j): [string, string] => [`events[${i}].flights[${j}].date`, f.date]),
    ];
    for (const [path, date] of dates) {
      if (date < earliest || date > latest) {
        error(path, `イベントの日付 ${date} が会期（${series.startDate}〜${series.endDate}）の前後1日に入っていません（ルール4）`);
      }
    }
    const firstFlight = e.flights.map((f) => f.date).sort()[0];
    if (firstFlight !== undefined && firstFlight !== e.startDate) {
      warn(`events[${i}].startDate`, `startDate は最初の Day 1 の日付（${firstFlight}）にしてください`);
    }
  });
  if (series.startDate >= addMonths(ctx.today, 24)) warn('startDate', '2年以上先の日付です。公開前に確認してください（ルール4）');

  // ルール5: 金額と通貨
  if (series.currency !== null && !isIsoCurrency(series.currency)) {
    error('currency', `ISO 4217 にない通貨コードです: ${series.currency}（ルール5）`);
  }
  series.events.forEach((e, i) => {
    const p = `events[${i}]`;
    if (e.buyIn !== null && !(e.buyIn > 0)) error(`${p}.buyIn`, 'バイインは0より大きい数にしてください（ルール5）');
    if (e.fee !== null && (e.fee < 0 || (e.buyIn !== null && e.fee >= e.buyIn))) {
      error(`${p}.fee`, '手数料は0以上で、バイイン総額より小さい数にしてください（ルール5）');
    }
    if (e.guarantee !== null && !(e.guarantee > 0)) error(`${p}.guarantee`, '保証額（GTD）は0より大きい数にしてください（ルール5）');
    if (!isIsoCurrency(e.currency)) error(`${p}.currency`, `ISO 4217 にない通貨コードです: ${e.currency}（ルール5）`);
    if (series.currency !== null && e.currency !== series.currency) {
      warn(`${p}.currency`, `シリーズの通貨（${series.currency}）と違います。1シリーズの通貨は原則1種類です（ルール5）`);
    }
  });

  // ルール7: 禁止ドメインの URL は保存しない
  const urls: [string, string | null][] = [
    ['officialUrl', series.officialUrl],
    ['scheduleUrl', series.scheduleUrl],
    ...series.sources.map((u, i): [string, string] => [`sources[${i}]`, u]),
    ...series.events.map((e, i): [string, string] => [`events[${i}].sourceUrl`, e.sourceUrl]),
  ];
  for (const [path, url] of urls) {
    if (url !== null && isBlockedUrl(url, ctx.blockedDomains)) error(path, `禁止ドメインの URL は保存しません（ルール7）: ${url}`);
  }

  // 画面に出す公式リンクは、公式ドメイン（config/sources.yaml の official）に限る（SPEC.md 3章・7章）
  for (const [path, url] of [
    ['officialUrl', series.officialUrl],
    ['scheduleUrl', series.scheduleUrl],
  ] as const) {
    if (url !== null && findOfficialEntry(url, ctx.officialEntries) === null) {
      error(path, `公式ドメイン（config/sources.yaml の official）ではありません: ${url}`);
    }
  }

  // 形のそろい方
  const stem = fileStem(file);
  if (series.id !== stem) error('id', `ファイル名（${stem}.json）と id（${series.id}）が違います`);
  if (!isValidTimeZone(series.venue.timezone)) error('venue.timezone', `IANA のタイムゾーン名ではありません: ${series.venue.timezone}`);
  const expectedRegion = regionOfCountry(series.venue.country);
  if (expectedRegion !== null && expectedRegion !== series.region) {
    warn('region', `国 ${series.venue.country} の地域は通常「${REGION_LABELS[expectedRegion]}」です`);
  }
  const seen = new Set<string>();
  series.events.forEach((e, i) => {
    if (seen.has(e.id)) error(`events[${i}].id`, `イベントの id が重複しています: ${e.id}`);
    seen.add(e.id);
    const expected = expectedEventId(series.id, e.eventNo, e.name);
    // 番号が無く同じ名前のイベントが複数あるときは、開始日を足した id も認める（例: …--nightly-freezeout-2027-01-14）
    const withDate = e.eventNo === null ? `${expected}-${e.startDate}` : null;
    if (e.id !== expected && e.id !== withDate) error(`events[${i}].id`, `イベントの id は ${expected} にしてください`);
    if (e.eventNo !== null && !/^#\d+[A-Za-z]?$/.test(e.eventNo)) warn(`events[${i}].eventNo`, 'eventNo は "#12" の形にしてください');
  });
  if (series.status === 'schedule_published' && series.events.length === 0) {
    warn('status', 'スケジュール公開（schedule_published）なのにイベントがありません');
  }
  if (Date.parse(series.lastChangedAt) < Date.parse(series.firstSeenAt)) {
    warn('lastChangedAt', 'lastChangedAt が firstSeenAt より前になっています');
  }
  return issues;
}

/** ファイルをまたぐ検査（id の重複） */
export function validateSeriesSet(entries: readonly { file: string; series: Series }[]): Issue[] {
  const issues: Issue[] = [];
  const firstFile = new Map<string, string>();
  for (const { file, series } of entries) {
    const other = firstFile.get(series.id);
    if (other !== undefined) issues.push({ level: 'error', file, path: 'id', message: `id が ${other} と重複しています: ${series.id}` });
    else firstFile.set(series.id, file);
  }
  return issues;
}

/** ルール6: 過去実績 */
export function validatePastResult(result: PastResult, file: string, path: string, ctx: RuleContext): Issue[] {
  const issues: Issue[] = [];
  const error = (sub: string, message: string) => issues.push({ level: 'error', file, path: `${path}.${sub}`, message });
  if (!(result.buyIn > 0)) error('buyIn', 'バイインは0より大きい数にしてください（ルール6）');
  if (result.entries !== null && result.entries < 2) error('entries', 'エントリー数は2以上にしてください（ルール6）');
  if (result.firstPrize !== null && result.prizePool !== null && result.firstPrize > result.prizePool) {
    error('firstPrize', '優勝賞金が賞金プールを超えています（ルール6）');
  }
  if (result.prizePool !== null && result.entries !== null && result.prizePool > result.entries * result.buyIn * 1.05) {
    error('prizePool', '賞金プールが「エントリー数 × バイイン × 1.05」を超えています（ルール6）');
  }
  if (!isIsoCurrency(result.currency)) error('currency', `ISO 4217 にない通貨コードです: ${result.currency}`);
  if (isBlockedUrl(result.sourceUrl, ctx.blockedDomains)) error('sourceUrl', `禁止ドメインの URL は保存しません（ルール7）: ${result.sourceUrl}`);
  return issues;
}
