import { supabase } from './supabase';
import { decimalNumber } from './budget';

export interface DebtPerson { id: string; name: string }
export interface PersonalDebt { id: string; person_id: string; amount: number; date: string; description: string | null; closed_at: string | null; created_at: string }
export interface DebtFilters { person: string; status: 'all' | 'open' | 'closed'; search: string }

function fail(error: { code?: string; message: string }): never {
  if (['PGRST202', 'PGRST205', '42P01'].includes(error.code ?? '')) throw new Error('Debt setup is missing. Run supabase/migrations/011_people_and_debts.sql in Supabase SQL Editor, then try again.');
  throw new Error(error.message);
}
async function readAll(table: 'debt_people' | 'personal_debts', columns: string) {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase!.from(table).select(columns).order('id').range(offset, offset + 499);
    if (error) fail(error);
    rows.push(...data as unknown as Record<string, unknown>[]);
    if (data.length < 500) return rows;
  }
}
export async function loadDebts() {
  const [people, debts] = await Promise.all([
    readAll('debt_people', 'id,name'),
    readAll('personal_debts', 'id,person_id,amount,date,description,closed_at,created_at'),
  ]);
  return {
    people: (people as unknown as DebtPerson[]).sort((a, b) => a.name.localeCompare(b.name)),
    debts: (debts as unknown as PersonalDebt[]).map(debt => ({ ...debt, amount: Number(debt.amount) })).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)),
  };
}
export function debtSummary(people: DebtPerson[], debts: PersonalDebt[]) {
  const byPerson = people.map(person => {
    const records = debts.filter(debt => debt.person_id === person.id);
    const open = records.filter(debt => !debt.closed_at);
    return { ...person, outstanding: open.reduce((sum, debt) => sum + Math.round(debt.amount * 100), 0) / 100, openCount: open.length };
  });
  return { people: byPerson, outstanding: byPerson.reduce((sum, person) => sum + Math.round(person.outstanding * 100), 0) / 100, openCount: byPerson.reduce((sum, person) => sum + person.openCount, 0), peopleOwing: byPerson.filter(person => person.openCount > 0).length };
}
export function filterDebts(debts: PersonalDebt[], people: DebtPerson[], filters: DebtFilters) {
  const search = filters.search.trim().toLocaleLowerCase();
  const names = new Map(people.map(person => [person.id, person.name]));
  return debts.filter(debt => (!filters.person || debt.person_id === filters.person)
    && (filters.status === 'all' || (filters.status === 'closed' ? !!debt.closed_at : !debt.closed_at))
    && (!search || `${names.get(debt.person_id) ?? ''} ${debt.description ?? ''}`.toLocaleLowerCase().includes(search)));
}
export async function saveDebtPerson(id: string, name: string) {
  const { error } = await supabase!.rpc('save_debt_person', { p_id: id, p_name: name.trim() });
  if (error) fail(error);
}
export async function savePersonalDebt(id: string, personId: string, amount: string, date: string, description: string) {
  const { error } = await supabase!.rpc('save_personal_debt', { p_id: id, p_person_id: personId, p_amount: decimalNumber(amount), p_date: date, p_description: description.trim() || null });
  if (error) fail(error);
}
export async function closePersonalDebt(id: string) {
  const { error } = await supabase!.rpc('close_personal_debt', { p_id: id });
  if (error) fail(error);
}
