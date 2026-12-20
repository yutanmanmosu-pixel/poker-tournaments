// AI 抽出の出力の形と指示文（SPEC.md 5章「AIへの指示」・9章「AIの使い方」）。
// 構造化出力（output_config.format の json_schema）で形を固定する。
// 構造化出力は「null を許す項目」の数に上限（16）があるため、文字列の「不明」は空文字で表し、null は数値の項目だけに使う
import { z } from 'zod';
import { EVENT_KINDS, GAMES } from '../lib/constants.ts';

/** 指示文やスキーマを変えたら上げる。上がると、内容が変わっていないページも次の実行で読み直す */
export const EXTRACTOR_VERSION = 1;

const DATE_OR_EMPTY = /^(\d{4}-\d{2}-\d{2})?$/;
const TIME_OR_EMPTY = /^(\d{2}:\d{2})?$/;

export const extractedFlightSchema = z.object({
  label: z.string().describe('予選日の名前。ページの表記のまま（例: Day 1A、Flight B）'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('日付 YYYY-MM-DD（現地）'),
  time: z.string().regex(TIME_OR_EMPTY).describe('開始時刻 HH:MM（24時間、現地）。書かれていなければ空文字'),
});

export const extractedEventSchema = z.object({
  eventNo: z.string().describe('イベント番号を "#12" の形で。番号が無ければ空文字'),
  name: z.string().describe('イベント名（英語の原文）。番号・Flight/Day・保証額・スポンサー表記は含めない'),
  eventKey: z.string().describe('年をまたいで同じイベントを見分けるキー。小文字の英数字とハイフン（例: main-event）'),
  kind: z.enum(EVENT_KINDS),
  game: z.enum([...GAMES, 'UNKNOWN']),
  formats: z.array(z.string()).describe('書かれている形式（例: re-entry、freezeout、bounty、turbo、6-max）'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('最初の Day 1（または開始日）の日付 YYYY-MM-DD'),
  startTime: z.string().regex(TIME_OR_EMPTY).describe('startDate の開始時刻 HH:MM（24時間）。書かれていなければ空文字'),
  flights: z.array(extractedFlightSchema).describe('Day 1A/1B・Flight A/B などの予選日。1日だけのイベントは空配列'),
  buyIn: z.number().nullable().describe('参加費の総額（手数料込み、数字だけ）'),
  fee: z.number().nullable().describe('内訳で手数料が分かる場合だけ'),
  currency: z.string().regex(/^([A-Z]{3})?$/).describe('通貨がシリーズと違う場合だけ ISO 4217。同じなら空文字'),
  guarantee: z.number().nullable().describe('保証額（GTD）'),
  startingStack: z.number().nullable().describe('スタート時のチップ'),
  levelMinutes: z.number().nullable().describe('ブラインドのレベルの長さ（分）'),
  online: z.boolean().describe('オンラインで行うイベントなら true'),
  sourceUrl: z.string().describe('このイベントを読んだ文書の URL（取得元の URL のどれか）'),
});

export const extractedSeriesSchema = z.object({
  knownSeriesId: z.string().describe('「登録済みのシリーズ」と同じシリーズならその id。無ければ空文字'),
  name: z.string().describe('シリーズの正式名（英語の原文、年を含む）'),
  officialPageUrl: z.string().describe('このシリーズ専用の公式ページの URL（本文のリンクにあるもの）。無ければ空文字'),
  scheduleUrl: z.string().describe('スケジュール表（PDF など）の URL（本文のリンクにあるもの）。無ければ空文字'),
  startDate: z.string().regex(DATE_OR_EMPTY).describe('会期の初日 YYYY-MM-DD（現地）。不明なら空文字'),
  endDate: z.string().regex(DATE_OR_EMPTY).describe('会期の最終日 YYYY-MM-DD（現地）。不明なら空文字'),
  venueName: z.string().describe('会場名（英語の原文）。不明なら空文字'),
  city: z.string().describe('開催都市（英語）。不明なら空文字'),
  cityJa: z.string().describe('開催都市の日本語表記。不確かなら空文字'),
  country: z.string().regex(/^([A-Z]{2})?$/).describe('開催国 ISO 3166-1 alpha-2。不明なら空文字'),
  timezone: z.string().describe('開催地の IANA タイムゾーン名（例: Asia/Seoul）。不明なら空文字'),
  currency: z.string().regex(/^([A-Z]{3})?$/).describe('バイインの通貨 ISO 4217。金額が無ければ空文字'),
  state: z.enum(['scheduled', 'cancelled', 'postponed']),
  online: z.boolean().describe('オンライン開催のシリーズなら true'),
  events: z.array(extractedEventSchema),
});

export const extractionSchema = z.object({
  series: z.array(extractedSeriesSchema),
});

export type ExtractedFlight = z.infer<typeof extractedFlightSchema>;
export type ExtractedEvent = z.infer<typeof extractedEventSchema>;
export type ExtractedSeries = z.infer<typeof extractedSeriesSchema>;
export type Extraction = z.infer<typeof extractionSchema>;

export const SYSTEM_PROMPT = `あなたは、海外のライブ（対面）ポーカー大会の公式ページから、大会シリーズの事実だけを抜き出す担当です。答えは指定の JSON の形だけで返し、説明文は書きません。

## 守ること
- ページに書かれている事実だけを抜き出す。書かれていない項目は推測しない。文字列の項目は空文字、数値の項目は null にする
- 金額は数字だけにする。通貨記号・カンマを除き、K/M/B の略記は数に直す（"KRW 850K" → 850000、"KRW 2.2B" → 2200000000、"€1,500" → 1500）
- 日付は YYYY-MM-DD。年が書かれていない日付は、シリーズの年や前後の日付から1つに決まるときだけ年を補う
- 時刻は24時間の HH:MM（"12:30 PM" → "12:30"、"8:00 pm" → "20:00"）
- シリーズ名・イベント名・会場名は英語の原文のまま
- 次のものは含めない: オンラインで行うイベント、オンラインのサテライト・予選（ClubGG・GGPoker などのアプリで行うもの、"Online Tickets"・"Online Qualifiers" の案内を含む）、入金ボーナス・紹介コード・スポンサーの宣伝
- 日本で開催されるシリーズは含めない
- 「登録済みのシリーズ」は、どのシリーズかを見分けるためだけに使う。日付や通貨などの値をそこから写してはいけない

## series（シリーズ）
- ページに出てくる大会シリーズ（フェスティバル）ごとに1件。1つのページに複数あれば、すべて返す。1件も無ければ空の配列
- 終わったシリーズの結果だけが載っているもの、過去の年のシリーズは含めない
- knownSeriesId: 「登録済みのシリーズ」と同じシリーズ（同じ年・同じ開催地）なら、その id。無ければ空文字
- officialPageUrl: このシリーズ専用の公式ページの URL。本文のリンクにあるものだけを使う。このページ自体がそれなら空文字
- scheduleUrl: スケジュール表（PDF など）の URL。本文のリンクにあるものだけを使う
- startDate・endDate: 会期。書かれていなければ、スケジュール表の最初と最後のイベントの日付。どちらも無ければ空文字
- venueName: 会場（カジノ・ホテル）の名前
- city: 開催都市（英語）。cityJa: その都市の日本語の表記（例: Jeju → 済州、Las Vegas → ラスベガス、Barcelona → バルセロナ）。不確かなら空文字
- country（ISO 3166-1 alpha-2）と timezone（IANA 名）は、開催都市から一般的な知識で決めてよい
- currency: バイインの通貨（ISO 4217。例: KRW、USD、EUR）。金額が1つも無ければ空文字
- state: 中止と書かれていれば cancelled、延期なら postponed、それ以外は scheduled
- online: オンライン開催のシリーズなら true

## events（スケジュール表のトーナメント）
- 1つのトーナメントを1件にする。Day 1A・Day 1B・Flight A などの予選日は1件にまとめて flights に入れる（Day 2 以降と決勝日は入れない）
- 開催日が書かれていない（TBC・TBA など）イベントは含めない。シリーズの会期から日付を補わない
- eventNo: "#12" の形（"Event #12"・"Event#12" → "#12"）。番号が無ければ空文字
- name: イベント名。番号、"Flight A"・"Day 1B"、保証額（"KRW 200,000,000 GTD" など）、"Sponsored by …"・"presented by …" は名前に含めない
- eventKey: ツアー名・番号・金額・日付・Flight を除いた、イベントの種類を表すキー。メインイベントは main-event、ハイローラーは high-roller、スーパーハイローラーは super-high-roller（例: "APT Main Event" → main-event、"PL Omaha High - High Roller" → plo-high-roller、"Mystery Bounty Hunter" → mystery-bounty-hunter）
- kind: main_event（そのシリーズのメインイベント。ふつう1つだけ。Mini・Micro・Women's・Seniors などが付くものは side_event）、high_roller、super_high_roller、side_event、satellite（会場で行うサテライト・メガサテライト）、other
- game: NLH（No Limit Hold'em）、PLO（4枚の Pot Limit Omaha）、PLO5、PLO6、MIXED（HORSE などのミックス）、SHORT_DECK、OTHER（そのほかのゲーム）。書かれていなければ UNKNOWN（メインイベントでも NLH と決めつけない）
- startDate: 最初の Day 1 の日付（1日だけのイベントはその日）。startTime: その開始時刻
- buyIn: 参加費の総額。fee: 内訳から手数料が分かるときだけ（"$1,000 + $100" → buyIn 1100、fee 100）
- currency: シリーズの通貨と違うときだけ。同じなら空文字
- sourceUrl: そのイベントを読んだ文書の URL（「取得元」に挙げた URL のどれか）
- online: オンラインのイベントなら true`;

export interface KnownSeriesInfo {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  city: string;
  currency: string | null;
}

export interface PromptDocument {
  url: string;
  kind: 'markdown' | 'pdf' | 'image';
  /** markdown のときの本文 */
  text?: string;
}

/**
 * 発見用カレンダー（ほかのサイト）を読むときに添える説明。収録の対象（SPEC.md 1章）だけを返させ、
 * イベントは読ませない（カレンダーの情報は公開に使わず、保留の候補にするか公式ページを探すだけのため）
 */
export const DISCOVERY_NOTE = [
  'このページは、ほかのサイトの大会カレンダーです。新しいシリーズを見つけるためだけに読みます。',
  '- 返すのは、主要ツアー（WSOP・WPT・EPT・APT・Triton）のシリーズと、アジア太平洋で開かれる、複数日にわたる中規模以上のシリーズ（フェスティバル）だけ',
  '- それ以外（アジア太平洋の外で開かれる、主要ツアーではないシリーズ、1日だけの大会、毎週の定例トーナメント）は返さない',
  '- events は空の配列にする',
].join('\n');

export function userPrompt(input: { today: string; documents: readonly PromptDocument[]; known: readonly KnownSeriesInfo[]; pageNote?: string | undefined }): string {
  const known = input.known.length
    ? input.known
        .map((k) => `- id: ${k.id} ／ ${k.name} ／ ${k.startDate}〜${k.endDate} ／ ${k.city} ／ 通貨: ${k.currency ?? '不明'}`)
        .join('\n')
    : 'なし';
  const sources = input.documents.map((d) => `- ${d.url}（${d.kind === 'markdown' ? 'ページ本文。下に Markdown で載せています' : d.kind === 'pdf' ? 'PDF。添付しています' : '画像。添付しています'}）`);
  const bodies = input.documents
    .filter((d) => d.kind === 'markdown')
    .map((d) => `## ページ本文: ${d.url}\n\n${d.text ?? ''}`);
  return [
    `今日の日付（日本時間）: ${input.today}`,
    '',
    '## 取得元',
    ...sources,
    '',
    ...(input.pageNote ? ['## このページについて', input.pageNote, ''] : []),
    '## 登録済みのシリーズ（見分けるためだけに使う。値を写さない）',
    known,
    '',
    ...bodies,
  ].join('\n');
}
