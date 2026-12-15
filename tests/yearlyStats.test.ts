import { describe, expect, it } from 'vitest';
import { yearlyTotals } from '../src/lib/yearlyStats';

describe('Yearly category totals', () => {
  it('sums allocations through the current month without counting carryover twice', () => {
    const budgets = [
      { month: '2025-12-01', budget_amount: '900', net_spent: 0 },
      { month: '2026-01-01', budget_amount: '100', net_spent: 0, available_budget: 500, remaining: 400 },
      { month: '2026-02-01', budget_amount: '200', net_spent: 0, available_budget: 600, remaining: 300 },
      { month: '2026-03-01', budget_amount: '400', net_spent: 0 },
    ];
    expect(yearlyTotals(budgets, [], '2026-02-01')).toEqual({ available: 300, spent: 0, spentPercentage: 0, loaned: 0 });
  });
  it('counts borrowed principal in this year and excludes cancelled loans', () => {
    const loans = [
      { loan_month: '2025-12-01', principal: 900, cancelled_at: null },
      { loan_month: '2026-01-01', principal: '200.25', cancelled_at: null, remaining_amount: 0 },
      { loan_month: '2026-02-01', principal: '100.50', cancelled_at: null },
      { loan_month: '2026-02-01', principal: 300, cancelled_at: '2026-02-03' },
      { loan_month: '2027-01-01', principal: 700, cancelled_at: null },
    ];
    expect(yearlyTotals([], loans, '2026-02-01')).toEqual({ available: 0, spent: 0, spentPercentage: null, loaned: 300.75 });
  });
  it('sums cents exactly and returns zero for empty data', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: '.1', net_spent: 0 }, { month: '2026-02-01', budget_amount: '.2', net_spent: 0 }], [], '2026-02-01').available).toBe(.3);
    expect(yearlyTotals([], [], '2026-01-01')).toEqual({ available: 0, spent: 0, spentPercentage: null, loaned: 0 });
  });
  it('includes December and resets at the January year boundary', () => {
    const budgets = [{ month: '2026-12-01', budget_amount: 600, net_spent: 0 }, { month: '2027-01-01', budget_amount: 700, net_spent: 0 }];
    expect(yearlyTotals(budgets, [], '2026-12-01').available).toBe(600);
    expect(yearlyTotals(budgets, [], '2027-01-01').available).toBe(700);
  });
});

describe('Yearly spending percentage', () => {
  it('uses net spending in the selected year through the current month', () => {
    const result = yearlyTotals([
      { month: '2025-12-01', budget_amount: 900, net_spent: 800 },
      { month: '2026-01-01', budget_amount: 100, net_spent: '60.10' },
      { month: '2026-02-01', budget_amount: 100, net_spent: '-10.10' },
      { month: '2026-03-01', budget_amount: 100, net_spent: 70 },
    ], [], '2026-02-01');
    expect(result.spent).toBe(50);
    expect(result.spentPercentage).toBe(25);
  });
  it('reports overspending above 100 percent', () => {
    const result = yearlyTotals([{ month: '2026-01-01', budget_amount: 100, net_spent: 150 }], [], '2026-01-01');
    expect(result.spent).toBe(150);
    expect(result.spentPercentage).toBe(150);
  });
  it('handles no allocated budget and net refunds without an invalid percentage', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: 0, net_spent: 50 }], [], '2026-01-01').spentPercentage).toBeNull();
    const result = yearlyTotals([{ month: '2026-01-01', budget_amount: 100, net_spent: -20 }], [], '2026-01-01');
    expect(result.spent).toBe(-20);
    expect(result.spentPercentage).toBe(-20);
  });
  it('adds spending in exact cents', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: 1, net_spent: '.1' }, { month: '2026-02-01', budget_amount: 1, net_spent: '.2' }], [], '2026-02-01').spent).toBe(.3);
  });
});
