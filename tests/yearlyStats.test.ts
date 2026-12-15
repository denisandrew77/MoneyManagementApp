import { describe, expect, it } from 'vitest';
import { yearlyTotals } from '../src/lib/yearlyStats';

describe('Yearly category totals', () => {
  it('sums allocations through the current month without counting carryover twice', () => {
    const budgets = [
      { month: '2025-12-01', budget_amount: '900', net_spent: 0, remaining: 0 },
      { month: '2026-01-01', budget_amount: '100', net_spent: 0, available_budget: 500, remaining: 400 },
      { month: '2026-02-01', budget_amount: '200', net_spent: 0, available_budget: 600, remaining: 300 },
      { month: '2026-03-01', budget_amount: '400', net_spent: 0, remaining: 0 },
    ];
    expect(yearlyTotals(budgets, [], '2026-02-01')).toEqual({ available: 300, spent: 0, remaining: 700, spentPercentage: 0, loaned: 0 });
  });
  it('counts borrowed principal in this year and excludes cancelled loans', () => {
    const loans = [
      { loan_month: '2025-12-01', principal: 900, cancelled_at: null },
      { loan_month: '2026-01-01', principal: '200.25', cancelled_at: null, remaining_amount: 0 },
      { loan_month: '2026-02-01', principal: '100.50', cancelled_at: null },
      { loan_month: '2026-02-01', principal: 300, cancelled_at: '2026-02-03' },
      { loan_month: '2027-01-01', principal: 700, cancelled_at: null },
    ];
    expect(yearlyTotals([], loans, '2026-02-01')).toEqual({ available: 0, spent: 0, remaining: 0, spentPercentage: null, loaned: 300.75 });
  });
  it('sums cents exactly and returns zero for empty data', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: '.1', net_spent: 0, remaining: 0 }, { month: '2026-02-01', budget_amount: '.2', net_spent: 0, remaining: 0 }], [], '2026-02-01').available).toBe(.3);
    expect(yearlyTotals([], [], '2026-01-01')).toEqual({ available: 0, spent: 0, remaining: 0, spentPercentage: null, loaned: 0 });
  });
  it('includes December and resets at the January year boundary', () => {
    const budgets = [{ month: '2026-12-01', budget_amount: 600, net_spent: 0, remaining: 0 }, { month: '2027-01-01', budget_amount: 700, net_spent: 0, remaining: 0 }];
    expect(yearlyTotals(budgets, [], '2026-12-01').available).toBe(600);
    expect(yearlyTotals(budgets, [], '2027-01-01').available).toBe(700);
  });
});

describe('Yearly spending percentage', () => {
  it('uses net spending in the selected year through the current month', () => {
    const result = yearlyTotals([
      { month: '2025-12-01', budget_amount: 900, net_spent: 800, remaining: 0 },
      { month: '2026-01-01', budget_amount: 100, net_spent: '60.10', remaining: 0 },
      { month: '2026-02-01', budget_amount: 100, net_spent: '-10.10', remaining: 0 },
      { month: '2026-03-01', budget_amount: 100, net_spent: 70, remaining: 0 },
    ], [], '2026-02-01');
    expect(result.spent).toBe(50);
    expect(result.spentPercentage).toBe(25);
  });
  it('reports overspending above 100 percent', () => {
    const result = yearlyTotals([{ month: '2026-01-01', budget_amount: 100, net_spent: 150, remaining: 0 }], [], '2026-01-01');
    expect(result.spent).toBe(150);
    expect(result.spentPercentage).toBe(150);
  });
  it('handles no allocated budget and net refunds without an invalid percentage', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: 0, net_spent: 50, remaining: 0 }], [], '2026-01-01').spentPercentage).toBeNull();
    const result = yearlyTotals([{ month: '2026-01-01', budget_amount: 100, net_spent: -20, remaining: 0 }], [], '2026-01-01');
    expect(result.spent).toBe(-20);
    expect(result.spentPercentage).toBe(-20);
  });
  it('adds spending in exact cents', () => {
    expect(yearlyTotals([{ month: '2026-01-01', budget_amount: 1, net_spent: '.1', remaining: 0 }, { month: '2026-02-01', budget_amount: 1, net_spent: '.2', remaining: 0 }], [], '2026-02-01').spent).toBe(.3);
  });
});

describe('Yearly remaining category balances', () => {
  it('adds every monthly remaining balance including carryover and loan adjustments', () => {
    // January: 100 allowance - 150 spending + 50 loan = 0.
    // February: 100 allowance - 20 spending - 25 repayment = 55.
    // March: 100 allowance + 55 carryover - 10 spending - 25 repayment = 120.
    const result = yearlyTotals([
      { month: '2026-01-01', budget_amount: 100, net_spent: 150, remaining: 0 },
      { month: '2026-02-01', budget_amount: 100, net_spent: 20, remaining: 55 },
      { month: '2026-03-01', budget_amount: 100, net_spent: 10, remaining: 120 },
    ], [], '2026-03-01');
    expect(result.remaining).toBe(175);
    expect(result.available).toBe(300);
  });
  it('keeps negative balances and exact cents and excludes other years and future months', () => {
    const result = yearlyTotals([
      { month: '2025-12-01', budget_amount: 100, net_spent: 0, remaining: 500 },
      { month: '2026-01-01', budget_amount: 100, net_spent: 110.10, remaining: '-10.10' },
      { month: '2026-02-01', budget_amount: 100, net_spent: 90.10, remaining: '-0.20' },
      { month: '2026-03-01', budget_amount: 100, net_spent: 0, remaining: 200 },
    ], [], '2026-02-01');
    expect(result.remaining).toBe(-10.3);
  });
});

describe('Yearly category money additions', () => {
  it('includes extra money once in available budget and the spending percentage', () => {
    const result = yearlyTotals([
      { month: '2026-01-01', budget_amount: 100, category_credit: '25.20', net_spent: 50, remaining: '75.20' },
      { month: '2026-02-01', budget_amount: 100, category_credit: 0, net_spent: 0, remaining: '175.20' },
    ], [], '2026-02-01');
    expect(result.available).toBe(225.2);
    expect(result.spent).toBe(50);
    expect(result.spentPercentage).toBeCloseTo(50 / 225.2 * 100);
    expect(result.remaining).toBe(250.4);
  });
});
