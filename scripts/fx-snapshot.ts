// npm run fx:snapshot: Frankfurter から最新の為替レートを取り、data/fx.json に「1通貨あたりの円」で書く。
// フェーズ1では手動で1回だけ動かす。毎日の更新と、取得に失敗したときに前回のレートを残す仕組みはフェーズ2で作る
import { writeFileSync } from 'node:fs';
import { fxFilePath } from '../src/lib/data.ts';
import { fxRatesSchema } from '../src/lib/schema.ts';

const API = 'https://api.frankfurter.dev/v1/latest?base=EUR';

interface FrankfurterLatest {
  base: string;
  date: string;
  rates: Record<string, number>;
}

const res = await fetch(API, { headers: { accept: 'application/json', 'user-agent': 'poker-tournaments-fx/0.1' } });
if (!res.ok) throw new Error(`Frankfurter から取得できませんでした（HTTP ${res.status}）`);
const body = (await res.json()) as FrankfurterLatest;
const jpyPerEur = body.rates?.JPY;
if (body.base !== 'EUR' || typeof jpyPerEur !== 'number') throw new Error('Frankfurter の応答が想定と違います');

const round = (value: number) => Number(value.toPrecision(6));
const jpyPerUnit: Record<string, number> = { EUR: round(jpyPerEur) };
for (const [currency, perEur] of Object.entries(body.rates)) {
  if (currency !== 'JPY') jpyPerUnit[currency] = round(jpyPerEur / perEur);
}

const fx = fxRatesSchema.parse({
  date: body.date,
  provider: 'frankfurter',
  jpyPerUnit: Object.fromEntries(Object.entries(jpyPerUnit).sort(([a], [b]) => a.localeCompare(b))),
});
writeFileSync(fxFilePath(), `${JSON.stringify(fx, null, 2)}\n`);
console.log(`${fxFilePath()} に ${fx.date} のレート（${Object.keys(fx.jpyPerUnit).length}通貨）を書きました`);
