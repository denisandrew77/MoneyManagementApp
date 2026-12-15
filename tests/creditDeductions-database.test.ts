import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, afterEach, afterAll, describe, it, expect } from 'vitest';
const db=new PGlite();
const user='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const category='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const gas='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const purchase='cccccccc-cccc-4ccc-cccc-cccccccccccc';
const currentPurchase='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const topUp='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const deduction='ffffffff-ffff-4fff-8fff-ffffffffffff';
const month="date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
const today="(now() at time zone 'Europe/Bucharest')::date";
const previous=`(${month}-interval '1 month')::date`;
async function signIn(id=user,email='owner@example.com') { await db.exec(`reset role;select set_config('request.jwt.claims','${JSON.stringify({sub:id,email})}',false);set role authenticated;`); }
async function scalar(sql:string) {return Number((await db.query<{value:string}>(sql)).rows[0].value);}
async function save(amount='20.25',date=today) {return db.exec(`select public.save_credit_deduction('${deduction}',${amount},${date})`);}
beforeAll(async()=>{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;grant execute on all functions in schema auth to authenticated,anon;
    insert into auth.users values('${user}'),('${other}');`);
  for(const file of ['001_initial_schema.sql','002_salary_setup.sql','003_expenses_and_budget_carryover.sql','004_flying_blue_top_ups.sql','005_transaction_history_and_refunds.sql']) await db.exec(readFileSync(`supabase/migrations/${file}`,'utf8'));
  await db.exec(`insert into private.allowed_emails values('owner@example.com'),('other@example.com');
    insert into public.user_settings(user_id,salary) values('${user}',1000);
    insert into public.categories(id,user_id,name) values('${category}','${user}','Expenses'),('${gas}','${user}','Gas');
    insert into public.budget_months(user_id,month,salary_snapshot) values('${user}',${previous},1000),('${user}',${month},1000);
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${user}',id,'${category}','fixed',600,600 from public.budget_months;
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${user}',id,'${gas}','fixed',400,400 from public.budget_months;
    insert into public.expenses(id,user_id,category_id,amount,date,payment_source) values
      ('${purchase}','${user}','${category}',900,${previous},'flying_blue'),('${currentPurchase}','${user}','${category}',50,${today},'personal');
    insert into public.top_ups(id,user_id,amount,date) values('${topUp}','${user}',1000,${today});`);
  await db.exec(readFileSync('supabase/migrations/006_category_icons.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/007_positive_budget_carryover.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/010_flying_blue_credit_deductions.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/010_flying_blue_credit_deductions.sql','utf8'));
},30000);

beforeEach(async()=>{await signIn();});
afterEach(async()=>{await db.exec('reset role;delete from public.credit_deductions');});
afterAll(()=>db.close());
describe('Flying Blue credit deductions',()=>{
  it('deducts exact cents once, preserves budgets and records history',async()=>{
    const budget=await scalar(`select sum(remaining) as value from public.category_budget_summary`);
    await save(); await save();
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(79.75);
    expect(await scalar(`select sum(remaining) as value from public.category_budget_summary`)).toBe(budget);
    expect(await scalar('select salary as value from public.user_settings')).toBe(1000);
    expect(await scalar('select sum(amount) as value from public.top_ups')).toBe(1000);
    expect(await scalar("select amount as value from public.transaction_history where kind='credit_deduction'")).toBe(20.25);
    await expect(save('21')).rejects.toThrow(/different details/);
  });
  it('supports negative credit',async()=>{
    await save('150');
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(-50);
  });
  it('rejects invalid amounts and future dates',async()=>{
    for(const amount of ['0','-1','1.001','1000000000000',"'NaN'",'null']) await expect(save(amount)).rejects.toThrow(/positive amount/);
    await expect(save('1',`${today}+1`)).rejects.toThrow(/earlier date/);
    expect(await scalar('select count(*) as value from public.credit_deductions')).toBe(0);
  });
  it('isolates owners and blocks direct writes and unapproved accounts',async()=>{
    await save();
    await expect(db.exec('delete from public.credit_deductions')).rejects.toThrow(/permission/);
    await db.exec(`reset role;insert into public.user_settings(user_id,salary) values('${other}',1000)`);
    await signIn(other,'other@example.com');
    expect(await scalar('select count(*) as value from public.credit_deductions')).toBe(0);
    expect(await scalar("select count(*) as value from public.transaction_history where kind='credit_deduction'")).toBe(0);
    await expect(save()).rejects.toThrow(/unavailable/);
    await signIn(user,'unapproved@example.com');
    await expect(save()).rejects.toThrow(/Access denied/);
    await db.exec('reset role;set role anon');
    await expect(save()).rejects.toThrow(/permission/);
  });
});
