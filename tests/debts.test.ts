import { describe, expect, it } from 'vitest';
import { debtSummary, filterDebts, type PersonalDebt } from '../src/lib/debts';
const people = [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }, { id: 'carol', name: 'Carol' }];
const debts: PersonalDebt[] = [
  { id: '1', person_id: 'alice', amount: .1, date: '2026-01-01', description: 'Lunch', closed_at: null, created_at: '' },
  { id: '2', person_id: 'alice', amount: .2, date: '2026-01-02', description: 'Taxi', closed_at: null, created_at: '' },
  { id: '3', person_id: 'alice', amount: 100, date: '2026-01-03', description: 'Tickets', closed_at: '2026-01-04', created_at: '' },
  { id: '4', person_id: 'bob', amount: 200, date: '2026-01-04', description: null, closed_at: null, created_at: '' },
];
describe('People and debt totals', () => {
  it('sums only open debts per person and overall using cents', () => {
    const result = debtSummary(people, debts);
    expect(result.outstanding).toBe(200.3);
    expect(result.openCount).toBe(3);
    expect(result.peopleOwing).toBe(2);
    expect(result.people.map(person => person.outstanding)).toEqual([.3, 200, 0]);
  });
  it('removes settled debt from totals while keeping the record in history', () => {
    const closed = debts.map(debt => ({ ...debt, closed_at: '2026-01-05' }));
    expect(debtSummary(people, closed).outstanding).toBe(0);
    expect(filterDebts(closed, people, { person: '', status: 'closed', search: '' })).toHaveLength(4);
  });
  it('combines person, status and case-insensitive name or note search', () => {
    expect(filterDebts(debts, people, { person: 'alice', status: 'open', search: ' TAXI ' }).map(debt => debt.id)).toEqual(['2']);
    expect(filterDebts(debts, people, { person: '', status: 'all', search: 'ALICE' })).toHaveLength(3);
    expect(filterDebts(debts, people, { person: 'bob', status: 'closed', search: '' })).toHaveLength(0);
  });
  it('supports empty accounts and people without debts', () => {
    expect(debtSummary([], []).outstanding).toBe(0);
    expect(debtSummary(people, []).people.every(person => person.openCount === 0)).toBe(true);
  });
});
