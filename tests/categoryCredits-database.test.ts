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
async function save(amount = '25.20', date = today, selectedCategory = category) {
  return db.exec(`select public.save_category_credit('${debt}','${selectedCategory}',${amount},${date})`);
}
beforeAll(async () => {
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;grant execute on all functions in schema auth to authenticated,anon;
    insert into auth.users values('${user}'),('${other}');`);
  for (const file of readdirSync('supabase/migrations').filter(file => file.endsWith('.sql')).sort()) await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  await db.exec(readFileSync('supabase/migrations/012_category_credits.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/013_edit_delete_category_credits.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/013_edit_delete_category_credits.sql', 'utf8'));
  await db.exec(`insert into private.allowed_emails values('owner@example.com'),('other@example.com');insert into public.categories(id,user_id,name) values('${category}','${user}','Expenses');`);
  await signIn();
  await db.query('select public.save_budget_plan($1,$2::jsonb,$3)', [1000, JSON.stringify([{ category_id: category, allocation_type: 'fixed', allocation_value: 1000 }]), 500]);
}, 30000);
beforeEach(async () => { await db.exec('begin'); await signIn();  });
afterEach(async () => { await db.exec('rollback;reset role'); });
afterAll(() => db.close());

describe('Category money additions', () => {
  it('increases only the selected category and records the addition in history', async () => {
    await save(); await save();
    expect(await scalar('select remaining as value from public.category_budget_summary')).toBe(1025.2);
    expect(await scalar('select category_credit as value from public.category_budget_summary')).toBe(25.2);
    expect(await scalar('select net_spent as value from public.category_budget_summary')).toBe(0);
    expect(await scalar('select budget_amount as value from public.category_budget_summary')).toBe(1000);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(500);
    expect(await scalar('select salary as value from public.user_settings')).toBe(1000);
    expect(await scalar("select amount as value from public.transaction_history where kind='category_credit'")).toBe(25.2);
    await expect(guard(() => save('30'))).rejects.toThrow(/different details/);
  });
  it('does not change another category', async () => {
    await db.exec(`insert into public.categories(id,name) values('${person}','Other')`);
    await db.query('select public.save_budget_plan($1,$2::jsonb)', [1000, JSON.stringify([{ category_id: category, allocation_type: 'fixed', allocation_value: 500 }, { category_id: person, allocation_type: 'fixed', allocation_value: 500 }])]);
    await save('50');
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${category}'`)).toBe(550);
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${person}'`)).toBe(500);
  });
  it('carries additions forward alongside agreed loan repayments', async () => {
    const month = "date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
    await db.exec(`insert into public.expenses(category_id,amount,payment_source) values('${category}',1500,'personal');select public.create_category_loan('${person}','${category}',2,-500)`);
    await save('125');
    expect(await scalar(`select remaining as value from public.category_budget_summary where month=${month}`)).toBe(125);
    expect(await scalar(`select loan_adjustment as value from public.category_budget_summary where month=${month}`)).toBe(500);
    expect(await scalar(`select remaining as value from public.category_budget_summary where month=(${month}+interval '1 month')::date`)).toBe(875);
    expect(await scalar('select principal as value from public.category_loans')).toBe(500);
  });
  it('adds budget to a contribution target without fabricating a contribution', async () => {
    await db.query('select public.save_salary_setup($1,$2::jsonb)', [1000, JSON.stringify([{ category_id: category, name: 'Expenses', is_target: true, allocation_type: 'fixed', allocation_value: 1000 }])]);
    await save('50');
    expect(await scalar('select remaining as value from public.category_budget_summary')).toBe(1050);
    expect(await scalar('select net_spent as value from public.category_budget_summary')).toBe(0);
  });
  it('rejects invalid amounts, non-current dates and unknown categories', async () => {
    for (const amount of ['0', '-1', '1.001', '1000000000000', "'NaN'", 'null']) await expect(guard(() => save(amount))).rejects.toThrow(/positive amount/);
    await expect(guard(() => save('1', `${today}+1`))).rejects.toThrow(/current month/);
    await expect(guard(() => save('1', `date_trunc('month',${today})::date-1`))).rejects.toThrow(/current month/);
    await expect(guard(() => save('1', today, person))).rejects.toThrow(/active categories/);
    expect(await scalar('select count(*) as value from public.category_credits')).toBe(0);
  });
  it('isolates owners and blocks direct writes and unapproved accounts', async () => {
    await save();
    await expect(guard(() => db.exec('delete from public.category_credits'))).rejects.toThrow(/permission/);
    await signIn(other, 'other@example.com');
    expect(await scalar('select count(*) as value from public.category_credits')).toBe(0);
    expect(await scalar("select count(*) as value from public.transaction_history where kind='category_credit'")).toBe(0);
    await expect(guard(() => save())).rejects.toThrow(/active categories/);
    await signIn(user, 'unapproved@example.com');
    await expect(guard(() => save())).rejects.toThrow(/Access denied/);
    await db.exec('reset role;set role anon');
    await expect(guard(() => save())).rejects.toThrow(/permission/);
  });
});

async function creditVersion() {
  return (await db.query<{ version: string }>(`select updated_at::text as version from public.transaction_history where kind='category_credit' and id='${debt}'`)).rows[0].version;
}
async function editCredit(amount: string | null, selectedCategory = category, date = today, version?: string) {
  return db.query(`select public.edit_category_credit($1,$2,$3,$4,${date})`, [debt, version ?? await creditVersion(), selectedCategory, amount]);
}
async function removeCredit(version?: string) {
  return db.query('select public.delete_category_credit($1,$2)', [debt, version ?? await creditVersion()]);
}
describe('Editing and deleting category money', () => {
  it('updates the amount and history version without changing salary, spending or card credit', async () => {
    await save();
    const oldVersion = await creditVersion();
    await editCredit('40.10');
    expect(await scalar('select remaining as value from public.category_budget_summary')).toBe(1040.1);
    expect(await scalar("select amount as value from public.transaction_history where kind='category_credit'")).toBe(40.1);
    expect(await creditVersion()).not.toBe(oldVersion);
    expect(await scalar('select salary as value from public.user_settings')).toBe(1000);
    expect(await scalar('select net_spent as value from public.category_budget_summary')).toBe(0);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(500);
  });
  it('moves an addition to another category and month and recalculates both carryovers', async () => {
    const month = "date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
    const previous = `(${month}-interval '1 month')::date`;
    await db.exec(`insert into public.categories(id,name) values('${person}','Other')`);
    await db.query('select public.save_budget_plan($1,$2::jsonb)', [1000, JSON.stringify([{ category_id: category, allocation_type: 'fixed', allocation_value: 500 }, { category_id: person, allocation_type: 'fixed', allocation_value: 500 }])]);
    await db.exec(`reset role;
      insert into public.budget_months(user_id,month,salary_snapshot) values('${user}',${previous},1000);
      insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
        select '${user}',m.id,c.id,'fixed',500,500 from public.budget_months m cross join public.categories c where m.user_id='${user}' and m.month=${previous} and c.user_id='${user}';`);
    await signIn();
    await save('100');
    await editCredit('40', person, previous);
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${category}' and month=${month}`)).toBe(1000);
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${person}' and month=${previous}`)).toBe(540);
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${person}' and month=${month}`)).toBe(1040);
    await removeCredit();
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${person}' and month=${month}`)).toBe(1000);
    expect(await scalar("select count(*) as value from public.transaction_history where kind='category_credit'")).toBe(0);
  });
  it('removes credit already spent, allows a negative balance and preserves loans', async () => {
    const month = "date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
    await db.exec(`insert into public.expenses(category_id,amount,payment_source) values('${category}',1500,'personal');select public.create_category_loan('${person}','${category}',2,-500)`);
    await save('125');
    await db.exec(`insert into public.expenses(category_id,amount,payment_source) values('${category}',100,'personal')`);
    await removeCredit();
    expect(await scalar(`select remaining as value from public.category_budget_summary where month=${month}`)).toBe(-100);
    expect(await scalar(`select remaining as value from public.category_budget_summary where month=(${month}+interval '1 month')::date`)).toBe(650);
    expect(await scalar('select principal as value from public.category_loans')).toBe(500);
    expect(await scalar('select count(*) as value from public.category_loan_installments')).toBe(2);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(500);
  });
  it('rejects stale edits and deletes and invalid corrections', async () => {
    await save();
    const stale = await creditVersion();
    await editCredit('50');
    await expect(guard(() => editCredit('60', category, today, stale))).rejects.toThrow(/record changed/);
    await expect(guard(() => removeCredit(stale))).rejects.toThrow(/record changed/);
    await expect(guard(() => db.query('select public.delete_category_credit($1,$2)', [debt, null]))).rejects.toThrow(/record changed/);
    for (const amount of ['0', '-1', '1.001', '1000000000000', 'NaN', null]) await expect(guard(() => editCredit(amount))).rejects.toThrow(/positive amount/);
    await expect(guard(() => editCredit('10', category, `${today}+1`))).rejects.toThrow(/earlier date/);
    await expect(guard(() => editCredit('10', category, `date_trunc('month',${today})::date-1`))).rejects.toThrow(/no budget/);
    await expect(guard(() => editCredit('10', person))).rejects.toThrow(/active categories/);
    expect(await scalar('select amount as value from public.category_credits')).toBe(50);
  });
  it('blocks changes by other owners, unapproved users and anonymous callers', async () => {
    await save();
    const version = await creditVersion();
    await signIn(other, 'other@example.com');
    await expect(guard(() => editCredit('10', category, today, version))).rejects.toThrow(/not found/);
    await expect(guard(() => removeCredit(version))).rejects.toThrow(/not found/);
    await signIn(user, 'unapproved@example.com');
    await expect(guard(() => editCredit('10', category, today, version))).rejects.toThrow(/Access denied/);
    await expect(guard(() => removeCredit(version))).rejects.toThrow(/Access denied/);
    await db.exec('reset role;set role anon');
    await expect(guard(() => editCredit('10', category, today, version))).rejects.toThrow(/permission/);
    await expect(guard(() => removeCredit(version))).rejects.toThrow(/permission/);
  });
});
