import { supabase } from './supabase';

type BudgetMonth = { month: string; budget_amount: number | string; net_spent: number | string; remaining: number | string; category_credit?: number | string };
type YearLoan = { principal: number | string; loan_month: string; cancelled_at: string | null };

export function yearlyTotals(budgets: BudgetMonth[], loans: YearLoan[], month: string) {
  const start = `${month.slice(0, 4)}-01-01`;
  const end = `${Number(month.slice(0, 4)) + 1}-01-01`;
  const cents = (value: string | number) => Math.round(Number(value) * 100);
  const yearBudgets = budgets.filter(row => row.month >= start && row.month <= month);
  const availableCents = yearBudgets.reduce((sum, row) => sum + cents(row.budget_amount) + cents(row.category_credit ?? 0), 0);
  const spentCents = yearBudgets.reduce((sum, row) => sum + cents(row.net_spent), 0);
  return {
    available: availableCents / 100,
    spent: spentCents / 100,
    remaining: yearBudgets.reduce((sum, row) => sum + cents(row.remaining), 0) / 100,
    spentPercentage: availableCents > 0 ? spentCents / availableCents * 100 : null,
    loaned: loans.filter(row => row.loan_month >= start && row.loan_month < end && !row.cancelled_at).reduce((sum, row) => sum + cents(row.principal), 0) / 100,
  };
}

export async function loadYearlyStats(categoryId: string, month: string) {
  const start = `${month.slice(0, 4)}-01-01`;
  const end = `${Number(month.slice(0, 4)) + 1}-01-01`;
  const db = supabase!;
  const [budgets, loans] = await Promise.all([
    db.from('category_budget_summary').select('month,budget_amount,net_spent,remaining,category_credit').eq('category_id', categoryId).gte('month', start).lte('month', month).order('month'),
    (async () => {
      const rows: YearLoan[] = [];
      // Read every loan even when a year exceeds the API's default row limit.
      for (let offset = 0; ; offset += 500) {
        const result = await db.from('category_loans').select('principal,loan_month,cancelled_at').eq('category_id', categoryId).gte('loan_month', start).lt('loan_month', end).is('cancelled_at', null).order('id').range(offset, offset + 499);
        if (result.error) throw new Error(result.error.message);
        rows.push(...result.data);
        if (result.data.length < 500) return rows;
      }
    })(),
  ]);
  if (budgets.error) throw new Error(budgets.error.message);
  return yearlyTotals(budgets.data, loans, month);
}
