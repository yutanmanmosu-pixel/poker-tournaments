// Claude API での抽出（SPEC.md 9章）。API は呼ばず、SDK の応答を偽物で返す
import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeExtractor, costOf, parseExtraction, type ExtractRequest } from '../../src/crawl/ai.ts';
import type { CrawlConfig } from '../../src/lib/config.ts';

const CONFIG: CrawlConfig = {
  extractModel: 'small',
  retryModel: 'large',
  models: {
    small: { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5, effort: 'medium', refusalFallback: false, longInput: { aboveTokens: 100_000, inputUsdPerMTok: 0.5, outputUsdPerMTok: 2.5 } },
    large: { inputUsdPerMTok: 2, outputUsdPerMTok: 10, effort: 'high', refusalFallback: true },
  },
  limits: { aiCallsPerRun: 10, webSearchesPerRun: 0, pagesPerRun: 10, monthlyCostUsd: 10 },
  windowDays: 30,
};

const REQUEST: ExtractRequest = {
  today: '2027-01-04',
  documents: [
    { url: 'https://www.example.com/festival', kind: 'markdown', text: '# Festival\n\nSchedule' },
    { url: 'https://www.example.com/schedule.pdf', kind: 'pdf', bytes: new TextEncoder().encode('%PDF-1.7') },
  ],
  known: [{ id: 'example-festival-2027', name: 'Example Festival 2027', startDate: '2027-02-10', endDate: '2027-02-20', city: 'Sample City', currency: 'EUR' }],
};

const VALID = JSON.stringify({ series: [] });

/** client.beta.messages.stream(...).finalMessage() だけを持つ偽の SDK */
function fakeClient(reply: { stop_reason?: string; text?: string; model?: string } | Error) {
  const params: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(p: Record<string, unknown>) {
          params.push(p);
          return {
            async finalMessage() {
              if (reply instanceof Error) throw reply;
              return {
                model: reply.model ?? (p.model as string),
                stop_reason: reply.stop_reason ?? 'end_turn',
                content: [
                  { type: 'thinking', thinking: '' },
                  { type: 'text', text: reply.text ?? VALID },
                ],
                usage: { input_tokens: 2000, output_tokens: 400, cache_creation_input_tokens: null, cache_read_input_tokens: null },
              };
            },
          };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, params };
}

describe('ClaudeExtractor', () => {
  it('PDF を本文より前に置き、構造化出力と effort を設定ファイルから渡す', async () => {
    const { client, params } = fakeClient({});
    const result = await new ClaudeExtractor(CONFIG, client).extract(REQUEST, 'small');
    expect(result).toMatchObject({ ok: true, model: 'small', data: { series: [] }, usage: { inputTokens: 2000, outputTokens: 400 } });
    const p = params[0]!;
    expect(p).toMatchObject({ model: 'small', output_config: { effort: 'medium', format: { type: 'json_schema' } } });
    expect(p).not.toHaveProperty('fallbacks');
    const content = (p.messages as { content: { type: string; title?: string; text?: string }[] }[])[0]!.content;
    expect(content.map((b) => b.type)).toEqual(['document', 'text']);
    expect(content[0]!.title).toBe('https://www.example.com/schedule.pdf');
    expect(content[1]!.text).toContain('id: example-festival-2027');
    expect(content[1]!.text).toContain('## ページ本文: https://www.example.com/festival');
  });

  it('ページについての説明（発見用カレンダーなど）があれば、プロンプトに添える', async () => {
    const { client, params } = fakeClient({});
    await new ClaudeExtractor(CONFIG, client).extract({ ...REQUEST, pageNote: 'カレンダーです' }, 'small');
    await new ClaudeExtractor(CONFIG, client).extract(REQUEST, 'small');
    const textOf = (i: number) => (params[i]!.messages as { content: { type: string; text?: string }[] }[])[0]!.content.at(-1)!.text!;
    expect(textOf(0)).toContain('## このページについて\nカレンダーです');
    expect(textOf(1)).not.toContain('## このページについて');
  });

  it('refusalFallback のモデルでは、断られたときの切り替え（server-side fallback）を有効にする', async () => {
    const { client, params } = fakeClient({});
    await new ClaudeExtractor(CONFIG, client).extract(REQUEST, 'large');
    expect(params[0]).toMatchObject({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'high' } });
  });

  it('断られた・出力が切れた・JSON が違う、はどれも失敗（続けてよい失敗）として返す', async () => {
    const cases: [Parameters<typeof fakeClient>[0], string][] = [
      [{ stop_reason: 'refusal' }, '安全上の理由'],
      [{ stop_reason: 'max_tokens' }, 'で切れました'],
      [{ text: 'not json' }, 'JSON として読めませんでした'],
      [{ text: JSON.stringify({ series: [{ name: 'x' }] }) }, '出力の形が違います'],
    ];
    for (const [reply, message] of cases) {
      const result = await new ClaudeExtractor(CONFIG, fakeClient(reply).client).extract(REQUEST, 'small');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain(message);
        expect(result.fatal).toBe(false);
      }
    }
  });

  it('出力が上限で切れたことを知らせる（本文を分けて読み直すため）', async () => {
    expect(await new ClaudeExtractor(CONFIG, fakeClient({ stop_reason: 'max_tokens' }).client).extract(REQUEST, 'small')).toMatchObject({ ok: false, truncated: true });
    expect(await new ClaudeExtractor(CONFIG, fakeClient({ stop_reason: 'refusal' }).client).extract(REQUEST, 'small')).not.toHaveProperty('truncated');
  });

  it('API キーの誤りは「続けても無駄な失敗」として返す（巡回を止めて Issue にする）', async () => {
    const error = new Anthropic.AuthenticationError(401, { type: 'error' }, 'invalid x-api-key', new Headers());
    const result = await new ClaudeExtractor(CONFIG, fakeClient(error).client).extract(REQUEST, 'small');
    expect(result).toMatchObject({ ok: false, fatal: true });
  });

  it('利用上限・残高不足も「続けても無駄な失敗」として返す。ふつうの速度制限は続けてよい失敗', async () => {
    const apiError = (status: 400 | 429, type: string, message: string, errorCode?: string) => {
      const body = { type: 'error', error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) } };
      return status === 400 ? new Anthropic.BadRequestError(400, body, undefined, new Headers()) : new Anthropic.RateLimitError(429, body, undefined, new Headers());
    };
    const fatalErrors = [
      apiError(400, 'invalid_request_error', 'You have reached your specified API usage limits. You will regain access on 2027-02-01 at 00:00 UTC.'),
      apiError(429, 'rate_limit_error', 'You have reached your API usage limits: your organization has crossed its monthly API usage threshold.', 'enforced_spend_limit_reached'),
      apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'),
    ];
    for (const error of fatalErrors) {
      expect(await new ClaudeExtractor(CONFIG, fakeClient(error).client).extract(REQUEST, 'small')).toMatchObject({ ok: false, fatal: true });
    }
    const rateLimited = apiError(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit.');
    expect(await new ClaudeExtractor(CONFIG, fakeClient(rateLimited).client).extract(REQUEST, 'small')).toMatchObject({ ok: false, fatal: false });
  });

  it('設定に無いモデルは呼ばない', async () => {
    const { client, params } = fakeClient({});
    expect(await new ClaudeExtractor(CONFIG, client).extract(REQUEST, 'unknown')).toMatchObject({ ok: false, fatal: true });
    expect(params).toEqual([]);
  });
});

describe('costOf と parseExtraction', () => {
  it('100万トークンあたりの料金で費用を出し、入力が多い呼び出しは高い料金にする', () => {
    expect(costOf(CONFIG, 'small', 50_000, 1_000_000)).toBeCloseTo(0.505);
    expect(costOf(CONFIG, 'small', 1_000_000, 1_000_000)).toBeCloseTo(3);
    expect(costOf(CONFIG, 'small', 100_001, 0)).toBeCloseTo(0.0500005);
    expect(costOf(CONFIG, 'large', 1000, 1000)).toBeCloseTo(0.012);
  });

  it('空のシリーズ一覧は正しい応答', () => {
    expect(parseExtraction(VALID)).toEqual({ ok: true, data: { series: [] } });
  });
});
