// 抽出したシリーズを登録済みのデータと突き合わせ、新しいデータを作り、公開してよいか（SPEC.md 4章のルール8）を決める
import { addDays, diffDays } from '../lib/dates.ts';
import { regionOfCountry } from '../lib/regions.ts';
import type { Series, TournamentEvent } from '../lib/schema.ts';
import { expectedEventId, slugify, type Issue } from '../lib/validate.ts';
import { sha256 } from './content.ts';
import { lineageBaseName, resolveEventCurrency, stripYears, type CandidateEvent, type SeriesCandidate } from './normalize.ts';

export interface BundleContext {
  /** 実行の日時（ISO 8601） */
  now: string;
  /** 取得元の URL（設定や登録済みデータに書いてある URL） */
  documentUrls: readonly string[];
  /** 取得元の転送後の URL */
  finalUrls: readonly string[];
  /** 最初の HTML の URL（シリーズ専用ページが無いときの公式ページ） */
  primaryUrl: string;
  /** 取得元に含まれる PDF の URL（スケジュール表） */
  pdfUrl: string | null;
  /** 画像のスケジュールしか無かった（confidence を medium にする） */
  imageOnly: boolean;
  /** 情報源の設定にあるツアー名（名前から分からないときに使う） */
  tourHint: string | null;
  /** 複数のシリーズが載ったページ（一覧）。シリーズ専用ページが分からないとき、登録済みの公式ページを変えない */
  listPage?: boolean;
}

const TOUR_PREFIX: [RegExp, string][] = [
  [/^WSOP\b|^World Series of Poker\b/i, 'WSOP'],
  [/^WPT\b|^World Poker Tour\b/i, 'WPT'],
  [/^EPT\b|^European Poker Tour\b/i, 'EPT'],
  [/^APT\b|^Asian Poker Tour\b/i, 'APT'],
  [/^Triton\b/i, 'Triton'],
];

export function tourOf(name: string, hint: string | null): string | null {
  return TOUR_PREFIX.find(([re]) => re.test(name))?.[1] ?? hint;
}

function tokens(name: string): Set<string> {
  return new Set(
    slugify(stripYears(name))
      .split('-')
      .filter((t) => t.length > 1 && !['the', 'of', 'and', 'series', 'poker'].includes(t)),
  );
}

/** 名前の似ている度合い（単語の重なり。0〜1） */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  const common = [...ta].filter((t) => tb.has(t)).length;
  return common / new Set([...ta, ...tb]).size;
}

function overlaps(s: Series, startDate: string, endDate: string): boolean {
  return startDate <= addDays(s.endDate, 3) && endDate >= addDays(s.startDate, -3);
}

/** 会期の重なりが、短いほうの会期の何割か（0〜1） */
export function overlapRatio(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }): number {
  const start = a.startDate > b.startDate ? a.startDate : b.startDate;
  const end = a.endDate < b.endDate ? a.endDate : b.endDate;
  if (end < start) return 0;
  const shorter = Math.min(diffDays(a.startDate, a.endDate), diffDays(b.startDate, b.endDate)) + 1;
  return (diffDays(start, end) + 1) / shorter;
}

/** 登録済みのシリーズから、同じシリーズ（同じ年・同じ開催）を探す */
export function findMatch(c: SeriesCandidate, existing: readonly Series[]): Series | null {
  const start = c.startDate ?? c.endDate;
  const end = c.endDate ?? c.startDate;
  const year = start?.slice(0, 4) ?? /\b(?:19|20)\d{2}\b/.exec(c.name)?.[0] ?? null;
  // 1. AI が挙げた id。会期が重なるか、会期が無ければ同じ年なら認める
  if (c.knownSeriesId) {
    const s = existing.find((e) => e.id === c.knownSeriesId);
    if (s && (start && end ? overlaps(s, start, end) : year === s.startDate.slice(0, 4))) return s;
  }
  // 2. 同じ系譜（名前と都市）で同じ年
  const base = slugify(lineageBaseName(c.name));
  const city = c.venue.city ? slugify(c.venue.city) : null;
  for (const s of existing) {
    const [lineageName, lineageCity] = s.lineage.split('@');
    if (year !== s.startDate.slice(0, 4) || lineageName !== base) continue;
    if (city === null || lineageCity === city || slugify(s.venue.city) === city) return s;
  }
  // 3. 同じ都市で会期が重なり、名前が似ている（または同じ会場で会期の大半が重なる。会場のサイトではツアー名を省くことがある）
  if (city && start && end) {
    for (const s of existing) {
      if (!sameCity(s.venue.city, c.venue.city!) || !overlaps(s, start, end)) continue;
      if (nameSimilarity(s.name, c.name) >= 0.5) return s;
      if (c.venue.name && sameText(c.venue.name, s.venue.name) && overlapRatio(s, { startDate: start, endDate: end }) >= 0.5) return s;
    }
  }
  return null;
}

function sameText(a: string | null, b: string | null): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

/** 都市名の表記ゆれ（"Jeju" と "Jeju City" など）は同じ都市とみなす */
export function sameCity(a: string, b: string): boolean {
  const x = slugify(a);
  const y = slugify(b);
  return x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`);
}

/** イベントに id と通貨を付ける。番号の無いイベントで名前が重なったときは id に開始日を足す */
export function finalizeEvents(seriesId: string, events: readonly CandidateEvent[], seriesCurrency: string | null, country: string): {
  events: TournamentEvent[];
  dropped: string[];
} {
  const out: TournamentEvent[] = [];
  const dropped: string[] = [];
  const nameCount = new Map<string, number>();
  for (const e of events) {
    if (e.eventNo === null) nameCount.set(slugify(e.name), (nameCount.get(slugify(e.name)) ?? 0) + 1);
  }
  const used = new Set<string>();
  for (const e of events) {
    const currency = resolveEventCurrency(e, seriesCurrency, country);
    if (currency === null) {
      dropped.push(`通貨が分からないイベントを除外: ${e.name}`);
      continue;
    }
    let id = expectedEventId(seriesId, e.eventNo, e.name);
    if (e.eventNo === null && (nameCount.get(slugify(e.name)) ?? 0) > 1) id = `${id}-${e.startDate}`;
    if (used.has(id)) {
      dropped.push(`id が重なるイベントを除外: ${e.name}（${e.startDate}）`);
      continue;
    }
    used.add(id);
    out.push({ id, ...e, currency });
  }
  out.sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.id.localeCompare(b.id));
  return { events: out, dropped };
}

function seriesStatus(c: SeriesCandidate, eventCount: number): Series['status'] {
  if (c.state !== 'scheduled') return c.state;
  return eventCount > 0 ? 'schedule_published' : 'announced';
}

/** シリーズ専用ページの URL。取得したページ自身（転送後の URL や、その下のタブ）なら取得元の URL にそろえる */
function officialUrlOf(c: SeriesCandidate, ctx: BundleContext, prev: Series | null = null): string {
  const page = c.officialPageUrl;
  if (page === null) return prev && ctx.listPage ? prev.officialUrl : ctx.primaryUrl;
  const same = [...ctx.documentUrls, ...ctx.finalUrls].some((u) => page === u || page.startsWith(u.endsWith('/') ? u : `${u}/`));
  return same ? ctx.primaryUrl : page;
}

function uniq(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export type NewSeriesResult = { ok: true; series: Series; dropped: string[] } | { ok: false; reason: string };

/** 登録されていないシリーズのデータを作る。必要な項目が足りなければ理由を返す（_pending/ に置く） */
export function buildNewSeries(
  c: SeriesCandidate,
  ctx: BundleContext,
  existingIds: ReadonlySet<string>,
  knownLineages: readonly string[],
): NewSeriesResult {
  const missing = [
    c.startDate ? null : '開始日',
    c.endDate ? null : '終了日',
    c.venue.name ? null : '会場名',
    c.venue.city ? null : '都市',
    c.venue.country ? null : '国',
    c.venue.timezone ? null : 'タイムゾーン',
  ].filter((m): m is string => m !== null);
  if (missing.length) return { ok: false, reason: `${missing.join('・')}が分かりません` };
  const startDate = c.startDate!;
  const city = c.venue.city!;
  const country = c.venue.country!;

  const baseId = `${slugify(stripYears(c.name))}-${startDate.slice(0, 4)}`;
  let id = baseId;
  for (let n = 2; existingIds.has(id); n++) id = `${baseId}-${n}`;

  const lineageName = slugify(lineageBaseName(c.name));
  const citySlug = slugify(city);
  // 過去の開催と同じ系譜があれば使う（名前の表記が年で少し違っても、同じ都市で名前が似ていれば同じ系譜）
  const sameCityLineages = knownLineages.filter((l) => l.endsWith(`@${citySlug}`));
  const lineage =
    sameCityLineages.find((l) => l === `${lineageName}@${citySlug}`) ??
    sameCityLineages.find((l) => nameSimilarity(l.split('@')[0]!.replace(/-/g, ' '), lineageName.replace(/-/g, ' ')) >= 0.6) ??
    `${lineageName}@${citySlug}`;

  const finalized = finalizeEvents(id, c.events, c.currency, country);
  const currency = c.currency ?? finalized.events.find((e) => e.buyIn !== null)?.currency ?? null;
  const series: Series = {
    id,
    lineage,
    name: c.name,
    tour: tourOf(c.name, ctx.tourHint),
    venue: { name: c.venue.name!, city, cityJa: c.venue.cityJa, country, timezone: c.venue.timezone! },
    region: regionOfCountry(country) ?? 'other',
    startDate,
    endDate: c.endDate!,
    currency,
    status: seriesStatus(c, finalized.events.length),
    officialUrl: officialUrlOf(c, ctx),
    scheduleUrl: c.scheduleUrl ?? ctx.pdfUrl,
    sources: uniq([...ctx.documentUrls]),
    lastCheckedAt: ctx.now,
    lastChangedAt: ctx.now,
    firstSeenAt: ctx.now,
    confidence: ctx.imageOnly ? 'medium' : 'high',
    events: finalized.events,
  };
  return { ok: true, series, dropped: finalized.dropped };
}

/** 登録済みのシリーズに、抽出した内容を重ねる。書かれていなかった項目は前の値を残す */
export function mergeIntoExisting(prev: Series, c: SeriesCandidate, ctx: BundleContext): { series: Series; dropped: string[] } {
  const city = c.venue.city && !sameCity(c.venue.city, prev.venue.city) ? c.venue.city : prev.venue.city;
  const country = c.venue.country ?? prev.venue.country;
  const venueName = c.venue.name && !sameText(c.venue.name, prev.venue.name) ? c.venue.name : prev.venue.name;
  const currency = c.currency ?? prev.currency;
  const finalized = finalizeEvents(prev.id, c.events, currency, country);
  // 読んだページにイベントが1件も無いときは、前のイベントを残す。「載っていない」は「無くなった」ではない
  // （例: 日程表は PDF にあり、その PDF を読めなかった。シリーズの概要だけのページだった）
  const keepEvents = finalized.events.length === 0 && prev.events.length > 0;
  const events = keepEvents ? prev.events : finalized.events;
  const notes = keepEvents ? [...finalized.dropped, `読んだページにイベントが無いため、登録済みのイベント（${prev.events.length}件）を残しました`] : finalized.dropped;
  const next: Series = {
    ...prev,
    // 登録済みのシリーズの名前は変えない（情報源ごとの表記ゆれで名前が行き来しないように。変えるときは人が直す）
    name: prev.name,
    tour: prev.tour ?? tourOf(c.name, ctx.tourHint),
    venue: {
      name: venueName,
      city,
      // 日本語の都市名と時間帯は、前の値があればそのまま使う（表記を毎回変えない）
      cityJa: city === prev.venue.city ? (prev.venue.cityJa ?? c.venue.cityJa) : c.venue.cityJa,
      country,
      timezone: city === prev.venue.city ? prev.venue.timezone : (c.venue.timezone ?? prev.venue.timezone),
    },
    region: regionOfCountry(country) ?? prev.region,
    startDate: c.startDate ?? prev.startDate,
    endDate: c.endDate ?? prev.endDate,
    currency: currency ?? events.find((e) => e.buyIn !== null)?.currency ?? null,
    status: seriesStatus(c, events.length),
    officialUrl: officialUrlOf(c, ctx, prev),
    scheduleUrl: c.scheduleUrl ?? ctx.pdfUrl ?? prev.scheduleUrl,
    sources: uniq([...ctx.documentUrls, ...prev.sources]),
    lastCheckedAt: ctx.now,
    confidence: ctx.imageOnly ? 'medium' : 'high',
    events,
  };
  next.lastChangedAt = fingerprint(next) === fingerprint(prev) ? prev.lastChangedAt : ctx.now;
  return { series: next, dropped: notes };
}

/** 表示に関わる内容のハッシュ（確認・変更・登録の日時は除く） */
export function fingerprint(s: Series): string {
  const { lastCheckedAt: _c, lastChangedAt: _ch, firstSeenAt: _f, ...rest } = s;
  return sha256(JSON.stringify(rest));
}

export interface ChangeDecision {
  kind: 'new' | 'update' | 'same';
  /** 自動で公開せず、要確認 PR にする理由（空なら公開してよい） */
  reviewReasons: string[];
  /** 変更点の説明（PR やまとめに書く） */
  changes: string[];
}

function eventLabel(e: TournamentEvent): string {
  return `${e.eventNo ? `${e.eventNo} ` : ''}${e.name}（${e.startDate}）`;
}

function money(v: number | null, currency: string): string {
  return v === null ? '—' : `${currency} ${v.toLocaleString('en-US')}`;
}

/** 変更点を人が読める形にする */
export function describeChanges(prev: Series | null, next: Series): string[] {
  if (prev === null) {
    return [
      `新しいシリーズ: ${next.name}（${next.startDate}〜${next.endDate}、${next.venue.name}・${next.venue.city}）`,
      `イベント ${next.events.length}件`,
    ];
  }
  const lines: string[] = [];
  const field = (label: string, a: string | null, b: string | null) => {
    if ((a ?? '') !== (b ?? '')) lines.push(`${label}: ${a ?? '（なし）'} → ${b ?? '（なし）'}`);
  };
  field('名前', prev.name, next.name);
  field('会期', `${prev.startDate}〜${prev.endDate}`, `${next.startDate}〜${next.endDate}`);
  field('会場', prev.venue.name, next.venue.name);
  field('都市', prev.venue.city, next.venue.city);
  field('通貨', prev.currency, next.currency);
  field('状態', prev.status, next.status);
  field('公式ページ', prev.officialUrl, next.officialUrl);
  field('スケジュール', prev.scheduleUrl, next.scheduleUrl);
  const before = new Map(prev.events.map((e) => [e.id, e]));
  const after = new Map(next.events.map((e) => [e.id, e]));
  const added = next.events.filter((e) => !before.has(e.id));
  const removed = prev.events.filter((e) => !after.has(e.id));
  const changed = next.events.filter((e) => {
    const old = before.get(e.id);
    return old !== undefined && JSON.stringify(old) !== JSON.stringify(e);
  });
  if (added.length || removed.length || changed.length) {
    lines.push(`イベント: ${prev.events.length}件 → ${next.events.length}件（追加 ${added.length}、削除 ${removed.length}、変更 ${changed.length}）`);
    const show = <T>(items: T[], f: (x: T) => string, label: string) => {
      for (const x of items.slice(0, 10)) lines.push(`- ${label}: ${f(x)}`);
      if (items.length > 10) lines.push(`- ${label}: ほか ${items.length - 10}件`);
    };
    show(added, eventLabel, '追加');
    show(removed, eventLabel, '削除');
    show(
      changed,
      (e) => {
        const old = before.get(e.id)!;
        const diffs: string[] = [];
        if (old.startDate !== e.startDate || old.startTime !== e.startTime) diffs.push(`開始 ${old.startDate} ${old.startTime ?? ''} → ${e.startDate} ${e.startTime ?? ''}`.trim());
        if (old.buyIn !== e.buyIn) diffs.push(`バイイン ${money(old.buyIn, old.currency)} → ${money(e.buyIn, e.currency)}`);
        if (old.guarantee !== e.guarantee) diffs.push(`保証 ${money(old.guarantee, old.currency)} → ${money(e.guarantee, e.currency)}`);
        if (old.name !== e.name) diffs.push(`名前 ${old.name} → ${e.name}`);
        return `${eventLabel(e)}${diffs.length ? `: ${diffs.join('、')}` : ''}`;
      },
      '変更',
    );
  }
  if (lines.length === 0 && fingerprint(prev) !== fingerprint(next)) lines.push('出典・信頼度などの細かな更新');
  return lines;
}

/** 公開してよいかを決める。検証エラー・2年以上先・ルール8（大きな変化）は要確認にする */
export function decideChange(prev: Series | null, next: Series, issues: readonly Issue[]): ChangeDecision {
  const reviewReasons: string[] = [];
  for (const i of issues) {
    if (i.level === 'error') reviewReasons.push(`検証エラー（${i.path || '全体'}）: ${i.message}`);
    else if (i.message.includes('2年以上先')) reviewReasons.push(`2年以上先の日付です（ルール4）`);
  }
  if (prev) {
    if (prev.startDate !== next.startDate || prev.endDate !== next.endDate) {
      reviewReasons.push(`会期が変わりました（${prev.startDate}〜${prev.endDate} → ${next.startDate}〜${next.endDate}、ルール8）`);
    }
    if (prev.events.length > 0 && next.events.length <= prev.events.length * 0.7) {
      reviewReasons.push(`イベント数が30%以上減りました（${prev.events.length}件 → ${next.events.length}件、ルール8）`);
    }
    if (!sameCity(prev.venue.city, next.venue.city)) reviewReasons.push(`開催都市が変わりました（${prev.venue.city} → ${next.venue.city}）`);
  }
  const kind = prev === null ? 'new' : fingerprint(prev) === fingerprint(next) ? 'same' : 'update';
  return { kind, reviewReasons, changes: kind === 'same' ? [] : describeChanges(prev, next) };
}
