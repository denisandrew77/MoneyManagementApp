import { supabase } from './supabase';
import { decimalNumber } from './budget';
import { expensePreview } from './expenses';

export function categoryCreditPreview(amount: string, remaining: number) {
  const preview = expensePreview(amount, remaining);
  return { valid: preview.valid, amount: preview.amount, after: (Math.round(remaining * 100) + Math.round(preview.amount * 100)) / 100 };
}
export async function saveCategoryCredit(id: string, categoryId: string, amount: string, date: string) {
  const { data, error } = await supabase!.rpc('save_category_credit', { p_id: id, p_category_id: categoryId, p_amount: decimalNumber(amount), p_date: date });
  if (error) {
    if (error.code === 'PGRST202') throw new Error('Category money setup is missing. Run supabase/migrations/012_category_credits.sql in Supabase SQL Editor, then try again.');
    throw new Error(error.message);
  }
  return { remaining: Number(data.remaining), isTarget: Boolean(data.is_target) };
}
