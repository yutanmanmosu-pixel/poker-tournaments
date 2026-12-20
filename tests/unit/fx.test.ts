import { describe, expect, it } from 'vitest';
import {
  formatEntriesApprox,
  formatMoney,
  formatMoneyWithYen,
  formatRate,
  formatYenApprox,
  formatYenRange,
  roundEntries,
  roundYen,
  toJpy,
} from '../../src/lib/fx.ts';

const rates = { EUR: 172.87, KRW: 0.12007, USD: 161.5 };

describe('円換算と丸め（SPEC.md 3章）', () => {
  it('1万円未満は百円単位、それ以上は有効数字2桁に丸める', () => {
    expect(roundYen(9_960)).toBe(10_000);
    expect(roundYen(8_449)).toBe(8_400);
    expect(roundYen(32_400)).toBe(32_000);
    expect(roundYen(854_000)).toBe(850_000);
    expect(roundYen(12_345_678)).toBe(12_000_000);
    expect(roundYen(149_000_000)).toBe(150_000_000);
  });

  it('「約」を付けて万・億で出す', () => {
    expect(formatYenApprox(32_400)).toBe('約3.2万円');
    expect(formatYenApprox(854_000)).toBe('約85万円');
    expect(formatYenApprox(12_345_678)).toBe('約1,200万円');
    expect(formatYenApprox(149_000_000)).toBe('約1.5億円');
    expect(formatYenApprox(9_960)).toBe('約1万円');
    expect(formatYenApprox(8_449)).toBe('約8,400円');
    expect(formatYenApprox(null)).toBe('—');
  });

  it('現地通貨を円にする。レートが無い通貨と金額不明は null', () => {
    expect(toJpy(5_000, 'EUR', rates)).toBeCloseTo(864_350);
    expect(toJpy(1_000, 'JPY', rates)).toBe(1_000);
    expect(toJpy(55_000, 'TWD', rates)).toBeNull();
    expect(toJpy(null, 'EUR', rates)).toBeNull();
    expect(toJpy(100, null, rates)).toBeNull();
  });

  it('バイインの幅を出す', () => {
    expect(formatYenRange(102_000, 41_000_000)).toBe('約10万〜4,100万円');
    expect(formatYenRange(86_000, 17_300_000)).toBe('約8.6万〜1,700万円');
    expect(formatYenRange(264_000, 264_000)).toBe('約26万円');
  });

  it('エントリー数は上から2桁で丸める', () => {
    expect(roundEntries(2_354)).toBe(2_400);
    expect(roundEntries(87)).toBe(87);
    expect(formatEntriesApprox(2_354)).toBe('約2,400');
    expect(formatEntriesApprox(null)).toBe('—');
  });

  it('現地通貨の原額と円換算を併記する', () => {
    expect(formatMoney(5_000, 'EUR')).toBe('€5,000');
    expect(formatMoney(2_200_000, 'KRW')).toBe('₩2,200,000');
    expect(formatMoneyWithYen(5_000, 'EUR', rates)).toBe('€5,000（約86万円）');
    expect(formatMoneyWithYen(55_000, 'TWD', rates)).toBe('NT$55,000（円換算 —）');
    expect(formatMoneyWithYen(null, 'EUR', rates)).toBe('—');
  });

  it('換算レートは1円未満の通貨を100単位で出す', () => {
    expect(formatRate('KRW', 0.12007)).toBe('100 KRW = 12.01円');
    expect(formatRate('EUR', 172.87)).toBe('1 EUR = 172.87円');
  });
});
