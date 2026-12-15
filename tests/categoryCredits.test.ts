import { describe, expect, it } from 'vitest';
import { categoryCreditPreview } from '../src/lib/categoryCredits';
describe('Adding money to a category', () => {
  it('adds exact cents and reduces a negative balance', () => {
    expect(categoryCreditPreview('0,20', .1)).toEqual({ valid: true, amount: .2, after: .3 });
    expect(categoryCreditPreview('75', -100).after).toBe(-25);
  });
  it('rejects invalid amounts', () => {
    for (const raw of ['', '0', '-1', '1.001', '1000000000000']) expect(categoryCreditPreview(raw, 100)).toEqual({ valid: false, amount: 0, after: 100 });
  });
});
