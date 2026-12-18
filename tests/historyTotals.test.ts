import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadHistory, loadHistoryTotals, sumHistoryAmounts, type HistoryFilters, type TransactionKind } from '../src/lib/history';

const mock = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ supabase: { from: mock.from } }));
const filters: HistoryFilters = { month: '2026-12', kind: '', account: '', category: '' };
type Amount = { kind: TransactionKind; amount: number | string };
function mockRows(rows: Amount[], error: { code?: string; message: string } | null = null) {
  const builders: Record<string, ReturnType<typeof vi.fn>>[] = [];
  mock.from.mockImplementation(() => {
    const builder: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'gte', 'lt', 'in', 'eq', 'or', 'order']) builder[method] = vi.fn(() => builder);
    builder.range = vi.fn(async (start: number, end: number) => ({ data: error ? null : rows.slice(start, end + 1), count: rows.length, error }));
    builders.push(builder);
    return builder;
  });
  return builders;
}
beforeEach(() => vi.clearAllMocks());
describe('History totals', () => {
  it('uses the displayed signs for every type and sums exact cents', () => {
    expect(sumHistoryAmounts([
      { kind: 'expense', amount: '10.10' },
      { kind: 'credit_deduction', amount: '2.20' },
      { kind: 'top_up', amount: '20.00' },
      { kind: 'refund', amount: '.10' },
      { kind: 'category_credit', amount: '.20' },
    ], true)).toEqual({ added: 20.3, deducted: 12.3, total: 8, count: 5 });
    expect(sumHistoryAmounts([])).toEqual({ added: 0, deducted: 0, total: 0, count: 0 });
    expect(sumHistoryAmounts([{ kind: 'expense', amount: '1.23' }]).total).toBe(-1.23);
  });
  it('totals all matching rows beyond both the visible page and API batch size', async () => {
    const rows: Amount[] = Array.from({ length: 537 }, () => ({ kind: 'expense', amount: '.10' }));
    const builders = mockRows(rows);
    expect(await loadHistoryTotals(filters)).toEqual({ added: 0, deducted: 53.7, total: -53.7, count: 537 });
    expect(builders[0].range).toHaveBeenCalledWith(0, 499);
    expect(builders[1].range).toHaveBeenCalledWith(500, 999);
  });
  it('applies identical month, transfer, account and category filters to the list and total', async () => {
    const builders = mockRows([]);
    const selected = { ...filters, kind: 'flying_blue_transfer', account: 'flying_blue', category: 'selected-category' };
    await loadHistory(selected, 0);
    await loadHistoryTotals(selected);
    expect(builders).toHaveLength(2);
    for (const builder of builders) {
      expect(builder.gte).toHaveBeenCalledWith('date', '2026-12-01');
      expect(builder.lt).toHaveBeenCalledWith('date', '2027-01-01');
      expect(builder.in).toHaveBeenCalledWith('kind', ['top_up', 'credit_deduction']);
      expect(builder.or).toHaveBeenCalledWith('account.eq.flying_blue,kind.eq.top_up');
      expect(builder.eq).toHaveBeenCalledWith('category_id', 'selected-category');
    }
  });
  it('supports all months and category budget filters without including top-ups', async () => {
    const builders = mockRows([]);
    await loadHistoryTotals({ month: '', kind: 'category_credit', account: 'category_budget', category: '' });
    expect(builders[0].gte).not.toHaveBeenCalled();
    expect(builders[0].lt).not.toHaveBeenCalled();
    expect(builders[0].eq).toHaveBeenCalledWith('kind', 'category_credit');
    expect(builders[0].eq).toHaveBeenCalledWith('account', 'category_budget');
    expect(builders[0].or).not.toHaveBeenCalled();
  });
  it('reports a failed totals fetch instead of showing an incomplete total', async () => {
    mockRows([], { message: 'Connection failed' });
    await expect(loadHistoryTotals(filters)).rejects.toThrow('Connection failed');
  });
});

describe('Flying Blue top-ups in history totals', () => {
  const rows: Amount[] = [{ kind: 'top_up', amount: 500 }, { kind: 'expense', amount: 100 }, { kind: 'refund', amount: 20 }];
  it('excludes transfers from the default total without hiding them from history', async () => {
    mockRows(rows);
    expect(await loadHistoryTotals(filters)).toEqual({ added: 20, deducted: 100, total: -80, count: 2 });
    expect((await loadHistory(filters, 0)).rows).toHaveLength(3);
  });
  it('excludes top-ups when only an account or month is selected', async () => {
    for (const account of ['', 'flying_blue', 'personal']) {
      mockRows(rows);
      expect((await loadHistoryTotals({ ...filters, account })).total).toBe(-80);
      expect((await loadHistoryTotals({ ...filters, month: '', account })).total).toBe(-80);
    }
  });
  it('includes top-ups only for explicitly selected transfer types', async () => {
    for (const kind of ['top_up', 'flying_blue_transfer']) {
      mockRows(kind === 'top_up' ? [{ kind: 'top_up', amount: 500 }] : [{ kind: 'top_up', amount: 500 }, { kind: 'credit_deduction', amount: 50 }]);
      expect(await loadHistoryTotals({ ...filters, kind })).toEqual(kind === 'top_up' ? { added: 500, deducted: 0, total: 500, count: 1 } : { added: 500, deducted: 50, total: 450, count: 2 });
    }
  });
  it('excludes top-ups across multiple result batches', async () => {
    mockRows([...Array.from({ length: 500 }, (): Amount => ({ kind: 'top_up', amount: 100 })), { kind: 'expense', amount: '.25' }]);
    expect((await loadHistoryTotals(filters)).total).toBe(-.25);
  });
});
