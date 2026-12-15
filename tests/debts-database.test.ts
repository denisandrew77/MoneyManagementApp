import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, afterEach, afterAll, describe, it, expect } from 'vitest';
const db = new PGlite();
const user = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const person = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const debt = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const category = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const today = "(now() at time zone 'Europe/Bucharest')::date";
async function signIn(id = user, email = 'owner@example.com') {
  await db.exec(`reset role;select set_config('request.jwt.claims','${JSON.stringify({ sub: id, email })}',false);set role authenticated;`);
}
async function scalar(sql: string) { return Number((await db.query<{ value: string }>(sql)).rows[0].value); }
async function guard(operation: () => Promise<unknown>) {
  await db.exec('savepoint expected_failure');
  try { const result = await operation(); await db.exec('release savepoint expected_failure'); return result; }
  catch (error) { await db.exec('rollback to savepoint expected_failure;release savepoint expected_failure'); throw error; }
}
async function save(amount = '25.20', date = today, ownerPerson = person) {
  return db.exec(`select public.save_personal_debt('${debt}','${ownerPerson}',${amount},${date},'Lunch')`);
}
beforeAll(async () => {
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;grant execute on all functions in schema auth to authenticated,anon;
    insert into auth.users values('${user}'),('${other}');`);
  for (const file of readdirSync('supabase/migrations').filter(file => file.endsWith('.sql')).sort()) await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  await db.exec(readFileSync('supabase/migrations/011_people_and_debts.sql', 'utf8'));
  await db.exec(`insert into private.allowed_emails values('owner@example.com'),('other@example.com');insert into public.categories(id,user_id,name) values('${category}','${user}','Expenses');`);
  await signIn();
  await db.query('select public.save_budget_plan($1,$2::jsonb,$3)', [1000, JSON.stringify([{ category_id: category, allocation_type: 'fixed', allocation_value: 1000 }]), 500]);
}, 30000);
beforeEach(async () => { await db.exec('begin'); await signIn(); await db.query('select public.save_debt_person($1,$2)', [person, 'Alice']); });
afterEach(async () => { await db.exec('rollback;reset role'); });
afterAll(() => db.close());
describe('People and debts database', () => {
  it('trims names, prevents duplicates and retries person creation safely', async () => {
    await db.query('select public.save_debt_person($1,$2)', [person, ' Alice ']);
    expect(await scalar('select count(*) as value from public.debt_people')).toBe(1);
    await expect(guard(() => db.query('select public.save_debt_person($1,$2)', [debt, 'alice']))).rejects.toThrow(/already exists/);
    await expect(guard(() => db.query('select public.save_debt_person($1,$2)', [debt, '  ']))).rejects.toThrow(/name/);
  });
  it('records multiple debts for one person and retries without adding debt twice', async () => {
    await save(); await save();
    await db.exec(`select public.save_personal_debt('dddddddd-dddd-4ddd-8ddd-dddddddddddd','${person}',0.10,${today},null)`);
    expect(await scalar('select sum(amount) as value from public.personal_debts where closed_at is null')).toBe(25.3);
    expect(await scalar('select count(*) as value from public.personal_debts')).toBe(2);
    await expect(guard(() => save('30'))).rejects.toThrow(/different details/);
  });
  it('closes debt once and preserves its full historical record', async () => {
    await save();
    await db.exec(`select public.close_personal_debt('${debt}');select public.close_personal_debt('${debt}')`);
    expect(await scalar('select count(*) as value from public.personal_debts where closed_at is null')).toBe(0);
    expect(await scalar('select amount as value from public.personal_debts where closed_at is not null')).toBe(25.2);
    // Retrying creation after closure must not reopen it.
    await save();
    expect(await scalar('select count(*) as value from public.personal_debts where closed_at is not null')).toBe(1);
  });
  it('rejects invalid amounts, dates and unknown people', async () => {
    for (const amount of ['0', '-1', '1.001', '1000000000000', "'NaN'", 'null']) await expect(guard(() => save(amount))).rejects.toThrow(/positive amount/);
    await expect(guard(() => save('1', `${today}+1`))).rejects.toThrow(/earlier date/);
    await expect(guard(() => save('1', today, other))).rejects.toThrow(/your people/);
    expect(await scalar('select count(*) as value from public.personal_debts')).toBe(0);
  });
  it('does not alter salary, budgets or Flying Blue credit', async () => {
    await save(); await db.exec(`select public.close_personal_debt('${debt}')`);
    expect(await scalar('select salary as value from public.user_settings')).toBe(1000);
    expect(await scalar('select remaining as value from public.category_budget_summary')).toBe(1000);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(500);
  });
  it('isolates owners, forbids cross-user changes and blocks direct writes', async () => {
    await save();
    await expect(guard(() => db.exec('delete from public.personal_debts'))).rejects.toThrow(/permission/);
    await expect(guard(() => db.exec("update public.debt_people set name='Changed'"))).rejects.toThrow(/permission/);
    await signIn(other, 'other@example.com');
    expect(await scalar('select count(*) as value from public.debt_people')).toBe(0);
    expect(await scalar('select count(*) as value from public.personal_debts')).toBe(0);
    await expect(guard(() => save())).rejects.toThrow(/your people/);
    await expect(guard(() => db.exec(`select public.close_personal_debt('${debt}')`))).rejects.toThrow(/not found/);
    await expect(guard(() => db.query('select public.save_debt_person($1,$2)', [person, 'Stolen']))).rejects.toThrow(/unavailable/);
  });
  it('blocks unapproved and anonymous accounts', async () => {
    await signIn(user, 'unapproved@example.com');
    expect(await scalar('select count(*) as value from public.debt_people')).toBe(0);
    await expect(guard(() => save())).rejects.toThrow(/Access denied/);
    await db.exec('reset role;set role anon');
    await expect(guard(() => save())).rejects.toThrow(/permission/);
    await expect(guard(() => db.exec('select * from public.personal_debts'))).rejects.toThrow(/permission/);
  });
});
