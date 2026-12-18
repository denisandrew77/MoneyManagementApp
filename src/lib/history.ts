import { supabase } from './supabase';
import { decimalNumber } from './budget';
export type TransactionKind = 'expense' | 'top_up' | 'refund' | 'credit_deduction' | 'category_credit';
export interface Transaction {
  kind: TransactionKind; id: string; date: string; amount: number; account: 'personal' | 'flying_blue' | 'category_budget';
  category_id: string | null; category_name: string | null; description: string | null; created_at: string; updated_at: string;
  expense_id: string | null; expense_date: string | null; expense_amount: number | null; expense_account: string | null;
  refunded_amount: number; remaining_refundable: number; refund_count: number; first_refund_date: string | null;
}
export interface HistoryFilters { month: string; kind: string; account: string; category: string }
export const HISTORY_PAGE_SIZE = 30;
function fail(error: { code?: string; message: string }): never {
  if (['PGRST202','PGRST205','42P01'].includes(error.code ?? '')) throw new Error('History setup is missing. Run supabase/migrations/005_transaction_history_and_refunds.sql in Supabase SQL Editor.');
  throw new Error(error.message);
}
function filteredHistoryQuery(filters: HistoryFilters, columns: string, count?: 'exact') {
  let query = supabase!.from('transaction_history').select(columns, { count });
  if (filters.month) {
    const start = `${filters.month}-01`;
    const [year, month] = filters.month.split('-').map(Number);
    const end = `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2,'0')}-01`;
    query = query.gte('date', start).lt('date', end);
  }
  if (filters.kind === 'flying_blue_transfer') query = query.in('kind', ['top_up', 'credit_deduction']);
  else if (filters.kind) query = query.eq('kind',filters.kind);
  if (filters.account === 'category_budget') query = query.eq('account', 'category_budget');
  else if (filters.account) query = query.or(`account.eq.${filters.account},kind.eq.top_up`);
  if (filters.category) query = query.eq('category_id',filters.category);
  return query;
}
export async function loadHistory(filters: HistoryFilters, page: number) {
  const query = filteredHistoryQuery(filters, '*', 'exact');
  const { data, count, error } = await query.order('date',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}).order('kind').range(page*HISTORY_PAGE_SIZE,(page+1)*HISTORY_PAGE_SIZE-1);
  if (error) fail(error);
  return { count: count ?? 0, rows: ((data ?? []) as unknown as Transaction[]).map(row => ({ ...row, amount:Number(row.amount), expense_amount:row.expense_amount === null ? null : Number(row.expense_amount), refunded_amount:Number(row.refunded_amount), remaining_refundable:Number(row.remaining_refundable), refund_count:Number(row.refund_count) })) as Transaction[] };
}
export interface HistoryTotals { added: number; deducted: number; total: number; count: number }
type HistoryAmount = { kind: TransactionKind; amount: number | string };
export function sumHistoryAmounts(rows: HistoryAmount[], includeTopUps = false): HistoryTotals {
  let added = 0, deducted = 0;
  const included = includeTopUps ? rows : rows.filter(row => row.kind !== 'top_up');
  for (const row of included) {
    const cents = Math.round(Number(row.amount) * 100);
    if (row.kind === 'expense' || row.kind === 'credit_deduction') deducted += cents;
    else added += cents;
  }
  return { added: added / 100, deducted: deducted / 100, total: (added - deducted) / 100, count: included.length };
}
export async function loadHistoryTotals(filters: HistoryFilters): Promise<HistoryTotals> {
  let added = 0, deducted = 0, count = 0;
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await filteredHistoryQuery(filters, 'kind,amount').order('id').order('kind').range(offset, offset + 499);
    if (error) fail(error);
    const batch = sumHistoryAmounts(data as unknown as HistoryAmount[], filters.kind === 'top_up' || filters.kind === 'flying_blue_transfer');
    added += Math.round(batch.added * 100); deducted += Math.round(batch.deducted * 100); count += batch.count;
    if (data.length < 500) return { added: added / 100, deducted: deducted / 100, total: (added - deducted) / 100, count };
  }
}
export async function loadHistoryCategories() {
  const { data, error } = await supabase!.from('categories').select('id,name,icon,is_archived').order('sort_order').order('name');
  if (error) fail(error);
  return data ?? [];
}
function failCategoryCredit(error: { code?: string; message: string }): never {
  if (error.code === 'PGRST202') throw new Error('Editing category money is not set up yet. Run supabase/migrations/013_edit_delete_category_credits.sql in Supabase SQL Editor, then try again.');
  throw new Error(error.message);
}
export async function editTransaction(row: Transaction, amount: string, date: string, account: string, category: string) {
  if (row.kind === 'category_credit') {
    const { error } = await supabase!.rpc('edit_category_credit', { p_id: row.id, p_expected_updated_at: row.updated_at, p_category_id: category || null, p_amount: decimalNumber(amount), p_date: date });
    if (error) failCategoryCredit(error);
    return;
  }
  const { error } = await supabase!.rpc('edit_transaction', { p_kind:row.kind,p_id:row.id,p_expected_updated_at:row.updated_at,p_amount:decimalNumber(amount),p_date:date,p_account:account,p_category_id:category || null,p_description:row.description });
  if (error) fail(error);
}
export async function deleteTransaction(row: Transaction, deleteRefunds: boolean) {
  if (row.kind === 'category_credit') {
    const { error } = await supabase!.rpc('delete_category_credit', { p_id: row.id, p_expected_updated_at: row.updated_at });
    if (error) failCategoryCredit(error);
    return;
  }
  const { error } = await supabase!.rpc('delete_transaction', {p_kind:row.kind,p_id:row.id,p_expected_updated_at:row.updated_at,p_delete_refunds:deleteRefunds});
  if (error) fail(error);
}
export async function createRefund(id: string, row: Transaction, amount: string, full: boolean, date: string, destination: string) {
  const { data, error } = await supabase!.rpc('create_refund', {p_refund_id:id,p_expense_id:row.id,p_amount:full ? null : decimalNumber(amount),p_full:full,p_date:date,p_destination:destination});
  if (error) fail(error);
  return Number(data.amount);
}
export const kindLabel = (kind: TransactionKind) => kind === 'category_credit' ? 'Money added to category' : kind === 'credit_deduction' ? 'Credit deduction' : kind === 'expense' ? 'Expense' : kind === 'top_up' ? 'Top-up' : 'Refund';
export const accountLabel = (account: string) => account === 'category_budget' ? 'Category budget' : account === 'flying_blue' ? 'Flying Blue' : 'Personal';
