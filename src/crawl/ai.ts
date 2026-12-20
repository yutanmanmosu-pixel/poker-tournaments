// Claude API で抽出する（SPEC.md 9章）。1回の呼び出しで1つの文書のまとまりを読み、構造化出力の JSON を返す。
// どのモデルで読むか（Haiku → 検証に落ちたら Sonnet）は呼ぶ側（run.ts）が決める
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { CrawlConfig } from '../lib/config.ts';
import { extractionSchema, SYSTEM_PROMPT, userPrompt, type Extraction, type KnownSeriesInfo } from './extraction.ts';

export type ExtractDocument =
  | { url: string; kind: 'markdown'; text: string }
  | { url: string; kind: 'pdf'; bytes: Uint8Array }
  | { url: string; kind: 'image'; bytes: Uint8Array; mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' };

export interface ExtractRequest {
  today: string;
  documents: readonly ExtractDocument[];
  known: readonly KnownSeriesInfo[];
  /** このページについての説明（発見用カレンダーなど）。プロンプトに添える */
  pageNote?: string | undefined;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export type ExtractResult =
  | { ok: true; model: string; data: Extraction; usage: Usage }
  | {
      ok: false;
      model: string;
      error: string;
      usage: Usage;
      /** API キーの誤り・残高不足など、続けても無駄なもの */
      fatal: boolean;
      /** 出力が上限で切れた（本文を分ければ読める。別のモデルでも同じように切れる） */
      truncated?: boolean;
    };

export interface Extractor {
  extract(request: ExtractRequest, model: string): Promise<ExtractResult>;
}

/** 1回の出力の上限。100件を超えるスケジュールでも足りる量にする */
const MAX_OUTPUT_TOKENS = 64_000;
/** 入力のトークン数の目安の上限（Haiku 5.5 は10万トークン以下だと単価が安い）。超える本文は分けて渡す */
export const MAX_INPUT_TOKENS = 90_000;

// 構造化出力に渡す JSON スキーマ（SDK が API で使える形に直したもの）。応答は自分で検査する
const OUTPUT_SCHEMA = zodOutputFormat(extractionSchema).schema;

/** 入力トークン数のおおよその見積もり（多めに見積もる。PDF は1ページあたり本文3,000＋画像1,568トークン） */
export function estimateInputTokens(documents: readonly ExtractDocument[], pdfPages: (bytes: Uint8Array) => number): number {
  let tokens = 3_000; // 指示文とスキーマ
  for (const d of documents) {
    if (d.kind === 'markdown') tokens += Math.ceil(d.text.length / 2.5);
    else if (d.kind === 'pdf') tokens += pdfPages(d.bytes) * 4_600;
    else tokens += 1_600;
  }
  return tokens;
}

export function costOf(config: CrawlConfig, model: string, inputTokens: number, outputTokens: number): number {
  const m = config.models[model];
  if (!m) return 0;
  const rates = m.longInput && inputTokens > m.longInput.aboveTokens ? m.longInput : m;
  return (inputTokens * rates.inputUsdPerMTok + outputTokens * rates.outputUsdPerMTok) / 1_000_000;
}

function contentBlocks(request: ExtractRequest): Anthropic.Beta.Messages.BetaContentBlockParam[] {
  const blocks: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  // PDF と画像は本文より前に置く（PDF の推奨どおり）
  for (const d of request.documents) {
    if (d.kind === 'pdf') {
      blocks.push({
        type: 'document',
        title: d.url,
        source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(d.bytes).toString('base64') },
      });
    } else if (d.kind === 'image') {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: d.mediaType, data: Buffer.from(d.bytes).toString('base64') } });
    }
  }
  const documents = request.documents.map((d) => (d.kind === 'markdown' ? { url: d.url, kind: d.kind, text: d.text } : { url: d.url, kind: d.kind }));
  blocks.push({ type: 'text', text: userPrompt({ today: request.today, documents, known: request.known, pageNote: request.pageNote }) });
  return blocks;
}

/** 返ってきた JSON を検査する。形が違えば理由を返す */
export function parseExtraction(text: string): { ok: true; data: Extraction } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `JSON として読めませんでした（${(error as Error).message}）` };
  }
  const result = extractionSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: `出力の形が違います: ${z.prettifyError(result.error).slice(0, 1500)}` };
  return { ok: true, data: result.data };
}

export class ClaudeExtractor implements Extractor {
  private readonly client: Anthropic;
  private readonly config: CrawlConfig;

  constructor(config: CrawlConfig, client?: Anthropic) {
    this.config = config;
    // API キーは環境変数 ANTHROPIC_API_KEY（GitHub Actions では Secrets）から読む
    this.client = client ?? new Anthropic({ maxRetries: 3, timeout: 15 * 60 * 1000 });
  }

  async extract(request: ExtractRequest, model: string): Promise<ExtractResult> {
    const settings = this.config.models[model];
    const zero: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    if (!settings) return { ok: false, model, error: `config/site.yaml の crawl.models に ${model} がありません`, usage: zero, fatal: true };
    try {
      const stream = this.client.beta.messages.stream({
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: contentBlocks(request) }],
        output_config: { effort: settings.effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
        // 安全上の理由で断られたとき、API 側で別のモデルに切り替える（対応するモデルだけ）
        ...(settings.refusalFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
      const message = await stream.finalMessage();
      const inputTokens = message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0);
      const outputTokens = message.usage.output_tokens;
      const usage: Usage = { inputTokens, outputTokens, costUsd: costOf(this.config, model, inputTokens, outputTokens) };
      const servedBy = message.model;
      if (message.stop_reason === 'refusal') {
        return { ok: false, model: servedBy, error: '安全上の理由で回答が断られました', usage, fatal: false };
      }
      if (message.stop_reason === 'max_tokens') {
        return { ok: false, model: servedBy, error: `出力が上限（${MAX_OUTPUT_TOKENS}トークン）で切れました`, usage, fatal: false, truncated: true };
      }
      if (message.stop_reason !== 'end_turn') {
        return { ok: false, model: servedBy, error: `想定外の終わり方です（stop_reason: ${message.stop_reason}）`, usage, fatal: false };
      }
      const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      const parsed = parseExtraction(text);
      if (!parsed.ok) return { ok: false, model: servedBy, error: parsed.error, usage, fatal: false };
      return { ok: true, model: servedBy, data: parsed.data, usage };
    } catch (error) {
      // 続けても無駄な失敗: キーの誤り・権限・残高不足・利用上限
      // （Console で決めた上限は 400「You have reached your specified API usage limits」、
      //   組織の上限は 429 で error_code が enforced_spend_limit_reached）
      const fatal =
        error instanceof Anthropic.AuthenticationError ||
        error instanceof Anthropic.PermissionDeniedError ||
        (error instanceof Anthropic.APIError && /credit balance|billing|usage limits|enforced_spend_limit_reached/i.test(error.message));
      const message = error instanceof Anthropic.APIError ? `API エラー ${error.status ?? ''}: ${error.message}` : (error as Error).message;
      return { ok: false, model, error: message.slice(0, 500), usage: zero, fatal };
    }
  }
}
