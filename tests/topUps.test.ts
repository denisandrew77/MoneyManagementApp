import { describe, it, expect } from 'vitest';
import { creditDeductionPreview, topUpPreview } from '../src/lib/topUps';
describe('Flying Blue top-up preview', () => {
  it('adds to credit, including negative balances, using exact cents', () => {
    expect(topUpPreview('600',-100)).toEqual({ valid: true, amount:600, after:500 });
    expect(topUpPreview('0,20',.10).after).toBe(.30);
  });
  it('rejects zero, negative, overlarge, or fractional-cent amounts', () => {
    for (const amount of ['0','-100','1.001','1000000000000','']) expect(topUpPreview(amount,100).valid).toBe(false);
  });
});

describe('Credit deduction preview', () => {
  it('subtracts exact cents and allows negative credit', () => {
    expect(creditDeductionPreview('0,20', .30)).toEqual({ valid:true, amount:.20, after:.10 });
    expect(creditDeductionPreview('150',100).after).toBe(-50);
    expect(creditDeductionPreview('20',-100).after).toBe(-120);
  });
  it('rejects invalid amounts without changing the preview balance', () => {
    for (const raw of ['', '0', '-1', '1.001', '1000000000000']) expect(creditDeductionPreview(raw,100)).toEqual({valid:false,amount:0,after:100});
  });
});
