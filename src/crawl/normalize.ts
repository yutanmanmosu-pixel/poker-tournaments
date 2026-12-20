// AI の出力を、サイトのデータ（SPEC.md 4章の Series・TournamentEvent）に近い形へ整える。
// ここでは「書かれていたこと」を正しい形にそろえるだけで、値を推測で足さない
import type { EventKind, Game } from '../lib/constants.ts';
import { isCalendarDate } from '../lib/dates.ts';
import { findOfficialEntry, isBlockedUrl, type OfficialDomainEntry } from '../lib/domains.ts';
import type { TournamentEvent } from '../lib/schema.ts';
import { isIsoCurrency, isValidTimeZone, slugify } from '../lib/validate.ts';
import type { ExtractedEvent, ExtractedSeries, Extraction } from './extraction.ts';

export interface CandidateEvent extends Omit<TournamentEvent, 'id' | 'currency'> {
  /** 書かれていた通貨。無ければシリーズの通貨を使う */
  currency: string | null;
}

export interface SeriesCandidate {
  knownSeriesId: string | null;
  name: string;
  officialPageUrl: string | null;
  scheduleUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  venue: { name: string | null; city: string | null; cityJa: string | null; country: string | null; timezone: string | null };
  currency: string | null;
  state: 'scheduled' | 'cancelled' | 'postponed';
  events: CandidateEvent[];
}

export interface NormalizeContext {
  /** 取得元の URL（AI に見せた URL）。イベントの sourceUrl はこの中から選ぶ */
  documentUrls: readonly string[];
  /** 取得元の本文にあったリンク（officialPageUrl・scheduleUrl はこの中にあるものだけ認める） */
  links: ReadonlySet<string>;
  blockedDomains: readonly string[];
  officialEntries: readonly OfficialDomainEntry[];
}

export interface NormalizeResult {
  candidates: SeriesCandidate[];
  /** 捨てたもの（日本開催・オンラインなど）の説明 */
  notes: string[];
}

const ONLINE = /\bonline\b|\bclubgg\b|\bggpoker\b/i;

/** 文字列を前後の空白を除いて返す。空なら null */
function str(value: string): string | null {
  const v = value.replace(/\s+/g, ' ').trim();
  return v === '' ? null : v;
}

function date(value: string): string | null {
  const v = value.trim();
  return isCalendarDate(v) ? v : null;
}

function time(value: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${m[2]}` : null;
}

function positive(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

function positiveInt(value: number | null): number | null {
  const v = positive(value);
  return v === null ? null : Math.round(v);
}

/** "Event #12"・"#12"・"12" → "#12"。番号でなければ null */
export function normalizeEventNo(value: string): string | null {
  if (/^\s*(?:day|flight|level)\b/i.test(value)) return null; // 予選日などは番号ではない
  const v = value
    .trim()
    .replace(/^event\s*/i, '')
    .replace(/^#\s*/, '')
    .replace(/\s+/g, '');
  if (v === '') return null;
  // "12"・"12A"・"N5"（ナイトリー）・"MS3"（メガサテライト）のような番号だけを認める
  return /^[A-Za-z]{0,2}\d+[A-Za-z]?$/.test(v) ? `#${v}` : null;
}

/** 「Sponsored by …」などのスポンサー表記を除く（オンライン運営会社の名前を画面に出さない） */
export function stripSponsor(text: string): string {
  return text
    .replace(/\s*[-–|,(]?\s*\b(?:sponsored|presented|powered)\s+by\b[^-–|)]*\)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** イベント名から、番号・予選日・保証額・スポンサー表記を除く（AI が残したときの保険） */
export function cleanEventName(name: string): string {
  return stripSponsor(name)
    .replace(/^(?:[A-Za-z]{2,6}\s+)?Event\s*#?\s*\d+[A-Za-z]?\s*[:\-–]\s*/i, '')
    .replace(/^#\d+[A-Za-z]?\s*[:\-–.]?\s*/, '')
    .replace(/\s*[-–]\s*(?:day|flight)\s*\d*[A-Za-z]?\b(?=\s*(?:[-–]|$))/gi, '')
    .replace(/\s*[-–]?\s*(?:[A-Z]{3}\s*|[$€£¥₩]\s*)[\d,.]+\s*[KMB]?\s*(?:GTD|guaranteed)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s\-–|,:]+$/, '')
    .trim();
}

const SIDE_MAIN = /\b(?:mini|micro|baby|women'?s|womens|ladies|seniors?|turbo|deepstack|second chance|warm[- ]?up)\b/i;
const SATELLITE = /\b(?:satellite|megasatellite|mega[- ]?sat|qualifier)s?\b|\b\d+\s+seats?\b/i;

/** AI の分類のうち、名前から明らかに違うものを直す */
export function guardKind(kind: EventKind, name: string): EventKind {
  if (kind !== 'satellite' && SATELLITE.test(name)) return 'satellite';
  if (kind === 'main_event' && SIDE_MAIN.test(name)) return 'side_event';
  return kind;
}

/** eventKey が空のときの予備。ツアー名・金額・ゲーム名の前置きを除いた名前のスラッグ */
export function fallbackEventKey(name: string, kind: EventKind): string {
  if (kind === 'main_event') return 'main-event';
  const base = name
    .replace(/^(?:APT|EPT|WPT|WSOPC?|Triton|PokerStars)\s+/i, '')
    .replace(/[$€£¥₩]\s*[\d,.]+[KMB]?\s*/gi, '')
    .replace(/\b[A-Z]{3}\s*[\d,.]+[KMB]?\b/g, '');
  return slugify(base) || 'event';
}

function officialLink(url: string, ctx: NormalizeContext): string | null {
  const v = str(url);
  if (v === null) return null;
  let normalized: string;
  try {
    const u = new URL(v);
    u.hash = '';
    normalized = u.toString();
  } catch {
    return null;
  }
  if (!ctx.links.has(normalized) && !ctx.documentUrls.includes(normalized)) return null;
  if (isBlockedUrl(normalized, ctx.blockedDomains)) return null;
  return findOfficialEntry(normalized, ctx.officialEntries) ? normalized : null;
}

function normalizeEvent(e: ExtractedEvent, ctx: NormalizeContext): CandidateEvent | null {
  if (e.online || ONLINE.test(e.name)) return null;
  const name = cleanEventName(e.name);
  if (name === '') return null;
  const flights = dedupeFlights(
    e.flights.flatMap((f) => {
      const d = date(f.date);
      const label = str(f.label);
      return d && label ? [{ label, date: d, time: time(f.time) }] : [];
    }),
  );
  const firstFlight = flights[0];
  const startDate = firstFlight?.date ?? date(e.startDate);
  if (startDate === null) return null;
  const kind = guardKind(e.kind, name);
  const buyIn = positive(e.buyIn);
  const fee = e.fee !== null && Number.isFinite(e.fee) && e.fee >= 0 && (buyIn === null || e.fee < buyIn) ? e.fee : null;
  const currency = str(e.currency);
  const source = str(e.sourceUrl);
  return {
    eventNo: normalizeEventNo(e.eventNo),
    name,
    eventKey: slugify(e.eventKey) || fallbackEventKey(name, kind),
    kind,
    game: e.game === 'UNKNOWN' ? null : (e.game as Game),
    formats: [...new Set(e.formats.map((f) => slugify(f)).filter(Boolean))],
    startDate,
    startTime: firstFlight ? (firstFlight.time ?? time(e.startTime)) : time(e.startTime),
    flights,
    buyIn,
    fee,
    currency: currency && isIsoCurrency(currency) ? currency : null,
    guarantee: positive(e.guarantee),
    startingStack: positiveInt(e.startingStack),
    levelMinutes: positiveInt(e.levelMinutes),
    sourceUrl: source && ctx.documentUrls.includes(source) ? source : ctx.documentUrls[0]!,
  };
}

function dedupeFlights(flights: TournamentEvent['flights']): TournamentEvent['flights'] {
  const seen = new Set<string>();
  return flights
    .filter((f) => {
      const key = `${f.label}|${f.date}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
}

/**
 * 同じ番号のイベントが複数あれば、予選日（flights）として1件にまとめる（AI が予選日を別々に返したときの保険）。
 * 番号が無く名前も開始日も同じものは重複として除く
 */
export function mergeDuplicateEvents(events: readonly CandidateEvent[]): CandidateEvent[] {
  const out: CandidateEvent[] = [];
  const byNo = new Map<string, CandidateEvent>();
  const seen = new Set<string>();
  for (const e of events) {
    if (e.eventNo !== null) {
      const prev = byNo.get(e.eventNo);
      if (!prev) {
        const copy = { ...e, flights: [...e.flights] };
        byNo.set(e.eventNo, copy);
        out.push(copy);
        continue;
      }
      const asFlights = e.flights.length ? e.flights : [{ label: 'Day 1', date: e.startDate, time: e.startTime }];
      if (prev.flights.length === 0) prev.flights.push({ label: 'Day 1', date: prev.startDate, time: prev.startTime });
      prev.flights = dedupeFlights([...prev.flights, ...asFlights]);
      prev.startDate = prev.flights[0]!.date;
      prev.startTime = prev.flights[0]!.time;
      continue;
    }
    const key = `${e.name}|${e.startDate}|${e.startTime ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

function normalizeSeries(s: ExtractedSeries, ctx: NormalizeContext, notes: string[]): SeriesCandidate | null {
  const name = str(stripSponsor(s.name));
  if (name === null) return null;
  if (s.online || ONLINE.test(name)) {
    notes.push(`オンライン開催のため除外: ${name}`);
    return null;
  }
  const country = str(s.country)?.toUpperCase() ?? null;
  if (country === 'JP') {
    notes.push(`日本開催のため除外: ${name}`);
    return null;
  }
  const events: CandidateEvent[] = [];
  for (const e of s.events) {
    const event = normalizeEvent(e, ctx);
    if (event) events.push(event);
    else if (e.online || ONLINE.test(e.name)) notes.push(`オンラインのイベントを除外: ${name} / ${e.name}`);
    else notes.push(`日付か名前が読めないイベントを除外: ${name} / ${e.name}`);
  }
  const timezone = str(s.timezone);
  const currency = str(s.currency);
  return {
    knownSeriesId: str(s.knownSeriesId),
    name,
    officialPageUrl: officialLink(s.officialPageUrl, ctx),
    scheduleUrl: officialLink(s.scheduleUrl, ctx),
    startDate: date(s.startDate),
    endDate: date(s.endDate),
    venue: {
      name: str(s.venueName),
      city: str(s.city),
      cityJa: str(s.cityJa),
      country: country && /^[A-Z]{2}$/.test(country) ? country : null,
      timezone: timezone && isValidTimeZone(timezone) ? timezone : null,
    },
    currency: currency && isIsoCurrency(currency) ? currency : null,
    state: s.state,
    events: mergeDuplicateEvents(events),
  };
}

export function normalizeExtraction(data: Extraction, ctx: NormalizeContext): NormalizeResult {
  const notes: string[] = [];
  const candidates = data.series.flatMap((s) => {
    const c = normalizeSeries(s, ctx, notes);
    return c ? [c] : [];
  });
  return { candidates, notes };
}

/** 年（4桁）を除いた名前。id と lineage の元にする */
export function stripYears(name: string): string {
  return name.replace(/\b(?:19|20)\d{2}\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** lineage の名前部分。年と「, 国名」などの後ろの説明を除く（例: "APT Jeju Classic, South Korea 2027" → "APT Jeju Classic"） */
export function lineageBaseName(name: string): string {
  return stripYears(name.split(',')[0] ?? name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// 金額の無いイベントは通貨が画面に出ないが、データの形として通貨が要る。そのときだけ国の通貨で埋める
const COUNTRY_CURRENCY: Record<string, string> = {
  US: 'USD', CA: 'CAD', MX: 'MXN', BS: 'USD', PA: 'USD', CR: 'CRC', DO: 'DOP', BR: 'BRL', AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', UY: 'UYU',
  GB: 'GBP', IE: 'EUR', FR: 'EUR', ES: 'EUR', PT: 'EUR', DE: 'EUR', AT: 'EUR', IT: 'EUR', MC: 'EUR', NL: 'EUR', BE: 'EUR', LU: 'EUR', MT: 'EUR',
  CY: 'EUR', GR: 'EUR', SI: 'EUR', SK: 'EUR', HR: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR', FI: 'EUR', ME: 'EUR', CZ: 'CZK', PL: 'PLN', HU: 'HUF',
  RO: 'RON', BG: 'BGN', RS: 'RSD', CH: 'CHF', DK: 'DKK', NO: 'NOK', SE: 'SEK', TR: 'TRY', GE: 'GEL', AM: 'AMD',
  KR: 'KRW', TW: 'TWD', HK: 'HKD', MO: 'MOP', CN: 'CNY', PH: 'PHP', VN: 'VND', KH: 'USD', TH: 'THB', MY: 'MYR', SG: 'SGD', ID: 'IDR', IN: 'INR',
  NP: 'NPR', LK: 'LKR', MN: 'MNT', KZ: 'KZT', AU: 'AUD', NZ: 'NZD', AE: 'AED', IL: 'ILS', EG: 'EGP', ZA: 'ZAR', MA: 'MAD',
};

/** イベントの通貨を決める。書かれた通貨 → シリーズの通貨 → （金額が無いときだけ）国の通貨。決まらなければ null */
export function resolveEventCurrency(event: CandidateEvent, seriesCurrency: string | null, country: string): string | null {
  if (event.currency) return event.currency;
  if (seriesCurrency) return seriesCurrency;
  const hasAmount = event.buyIn !== null || event.guarantee !== null || event.fee !== null;
  return hasAmount ? null : (COUNTRY_CURRENCY[country] ?? null);
}
