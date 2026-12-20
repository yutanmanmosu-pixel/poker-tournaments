// 円換算と金額の表示（SPEC.md 3章）

export type JpyRates = Readonly<Record<string, number>>;

/** 現地通貨の金額を円にする。金額・通貨が不明、またはレートが無い通貨なら null */
export function toJpy(amount: number | null, currency: string | null, rates: JpyRates): number | null {
  if (amount === null || currency === null) return null;
  if (currency === 'JPY') return amount;
  const rate = rates[currency];
  return rate === undefined ? null : amount * rate;
}

export function canConvert(currency: string | null, rates: JpyRates): boolean {
  return currency !== null && (currency === 'JPY' || rates[currency] !== undefined);
}

/** 1万円未満は百円単位、それ以上は有効数字2桁に丸める */
export function roundYen(yen: number): number {
  if (!Number.isFinite(yen) || yen <= 0) return 0;
  if (yen < 10_000) return Math.round(yen / 100) * 100;
  const exponent = Math.floor(Math.log10(yen));
  const unit = 10 ** (exponent - 1);
  return Math.round(yen / unit) * unit;
}

function trimNumber(value: number): string {
  const r = Math.round(value * 10) / 10;
  return Number.isInteger(r) ? r.toLocaleString('ja-JP') : r.toFixed(1);
}

/** 丸め済みの円を「3.2万円」「1,200万円」「1.5億円」の形にする */
export function formatYenValue(rounded: number): string {
  if (rounded >= 100_000_000) return `${trimNumber(rounded / 100_000_000)}億円`;
  if (rounded >= 10_000) return `${trimNumber(rounded / 10_000)}万円`;
  return `${Math.round(rounded).toLocaleString('ja-JP')}円`;
}

/** 円換算の表示。「約3.2万円」。換算できなければ「—」 */
export function formatYenApprox(yen: number | null): string {
  if (yen === null) return '—';
  return `約${formatYenValue(roundYen(yen))}`;
}

/** 円の幅「約10万〜4,100万円」。最小と最大が同じなら1つだけ出す */
export function formatYenRange(min: number, max: number): string {
  const a = formatYenValue(roundYen(min));
  const b = formatYenValue(roundYen(max));
  if (a === b) return `約${a}`;
  const head = /[万億]円$/.test(a) ? a.slice(0, -1) : a;
  return `約${head}〜${b}`;
}

/** エントリー数は上から2桁で丸める（2,354 → 2,400） */
export function roundEntries(entries: number): number {
  if (!Number.isFinite(entries) || entries <= 0) return 0;
  if (entries < 100) return Math.round(entries);
  const exponent = Math.floor(Math.log10(entries));
  const unit = 10 ** (exponent - 1);
  return Math.round(entries / unit) * unit;
}

export function formatEntriesApprox(entries: number | null): string {
  if (entries === null) return '—';
  return `約${roundEntries(entries).toLocaleString('ja-JP')}`;
}

/** 現地通貨の原額「€5,000」「₩2,200,000」「NT$55,000」。不明なら「—」 */
export function formatMoney(amount: number | null, currency: string | null): string {
  if (amount === null) return '—';
  if (currency === null) return amount.toLocaleString('en-US');
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString('en-US')}`;
  }
}

/** 現地通貨の原額と円換算を併記する。「€5,000（約93万円）」「NT$55,000（円換算 —）」 */
export function formatMoneyWithYen(amount: number | null, currency: string | null, rates: JpyRates): string {
  if (amount === null) return '—';
  const local = formatMoney(amount, currency);
  const yen = toJpy(amount, currency, rates);
  return yen === null ? `${local}（円換算 —）` : `${local}（${formatYenApprox(yen)}）`;
}

/** 換算レートの表示。1円未満の通貨は100単位で出す（「100 KRW = 12.01円」） */
export function formatRate(currency: string, jpyPerUnit: number): string {
  if (jpyPerUnit < 1) return `100 ${currency} = ${(jpyPerUnit * 100).toFixed(2)}円`;
  return `1 ${currency} = ${jpyPerUnit.toFixed(2)}円`;
}
