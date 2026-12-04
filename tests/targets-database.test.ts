import { readFileSync,readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll,beforeEach,afterEach,afterAll,describe,it,expect } from 'vitest';
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const target='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',normal='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const purchase='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const month="date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
const today="(now() at time zone 'Europe/Bucharest')::date";
async function signIn(id=owner,email='owner@example.com'){await db.exec(`reset role;select set_config('request.jwt.claims','${JSON.stringify({sub:id,email})}',false);set role authenticated;`);}
async function scalar(sql:string){return Number((await db.query<{value:string}>(sql)).rows[0].value);}
async function balance(offset=0,category=target){return scalar(`select remaining as value from public.category_budget_summary where category_id='${category}' and month=(${month}+interval '${offset} month')::date`);}
async function guard<T>(fn:()=>Promise<T>){await db.exec('savepoint test_error');try{const result=await fn();await db.exec('release savepoint test_error');return result;}catch(error){await db.exec('rollback to savepoint test_error;release savepoint test_error');throw error;}}
function plan(targetMode:boolean,normalMode=false){return [{category_id:target,name:'Savings',is_target:targetMode,allocation_type:'fixed',allocation_value:500},{category_id:normal,name:'Expenses',is_target:normalMode,allocation_type:'fixed',allocation_value:500}];}
beforeAll(async()=>{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;grant execute on all functions in schema auth to authenticated,anon;
    insert into auth.users values('${owner}'),('${other}');`);
  for(const name of readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort())await db.exec(readFileSync(`supabase/migrations/${name}`,'utf8'));
  await db.exec(`insert into private.allowed_emails values('owner@example.com'),('other@example.com');
    insert into public.user_settings(user_id,salary) values('${owner}',1000);
    insert into public.categories(id,user_id,name,is_target) values('${target}','${owner}','Savings',true),('${normal}','${owner}','Expenses',false);
    insert into public.budget_months(user_id,month,salary_snapshot) select '${owner}',(${month}+n*interval '1 month')::date,1000 from generate_series(0,2)n;
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount,is_target)
      select '${owner}',m.id,c.id,'fixed',500,500,c.is_target from public.budget_months m cross join public.categories c;
    insert into public.expenses(id,user_id,category_id,amount,date,payment_source) values
      ('${purchase}','${owner}','${target}',600,${today},'flying_blue'),(gen_random_uuid(),'${owner}','${normal}',600,${today},'personal');`);
},30000);
beforeEach(async()=>{await db.exec('begin');await signIn();});
afterEach(async()=>{await db.exec('rollback');await db.exec('reset role');});
afterAll(()=>db.close());
describe('Category-specific savings/giving targets',()=>{
  it('discards extra contributions next month while normal overspending still carries',async()=>{
    expect(await balance()).toBe(-100);expect(await balance(1)).toBe(500);
    expect(await balance(0,normal)).toBe(-100);expect(await balance(1,normal)).toBe(400);
    expect(await scalar(`select carry_in as value from public.category_budget_summary where month=(${month}+interval '1 month')::date and category_id='${target}'`)).toBe(0);
  });
  it('carries an unmet 100 lei target into a 600 lei target next month',async()=>{
    await db.exec(`update public.expenses set amount=400 where id='${purchase}'`);
    expect(await balance()).toBe(100);expect(await balance(1)).toBe(600);expect(await balance(2)).toBe(1100);
  });
  it('lets a later contribution catch up and resets again after exceeding the carried target',async()=>{
    await db.exec(`update public.expenses set amount=400 where id='${purchase}';
      insert into public.expenses(user_id,category_id,amount,date,payment_source) values('${owner}','${target}',650,(${month}+interval '1 month')::date,'personal');`);
    expect(await balance(1)).toBe(-50);expect(await balance(2)).toBe(500);
  });
  it('treats a refund as a reduction in contributions and recalculates the unmet target',async()=>{
    await db.exec(`insert into public.refunds(expense_id,amount,date,destination) values('${purchase}',200,${today},'flying_blue')`);
    expect(await balance()).toBe(100);expect(await balance(1)).toBe(600);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(-400);
  });
  it('saves the checkbox for any category while retaining earlier snapshots',async()=>{
    await db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(plan(true,true))]);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.categories where id='${normal}'`)).rows[0].is_target).toBe(true);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.category_budget_summary where category_id='${normal}' and month=${month}`)).rows[0].is_target).toBe(true);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.category_budget_summary where category_id='${normal}' and month=(${month}+interval '1 month')::date`)).rows[0].is_target).toBe(false);
    // The previous target's over-contribution cannot become next month's normal overspending.
    expect(await balance(1,normal)).toBe(500);
  });
  it('keeps previous monthly modes and allowances when the current checkbox changes',async()=>{
    await db.exec('reset role');
    await db.exec(`insert into public.budget_months(user_id,month,salary_snapshot) values('${owner}',(${month}-interval '1 month')::date,1000);
      insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount,is_target)
      select '${owner}',id,'${target}','fixed',500,500,false from public.budget_months where month=(${month}-interval '1 month')::date;
      insert into public.expenses(user_id,category_id,amount,date,payment_source) values('${owner}','${target}',600,(${month}-interval '1 month')::date,'personal');`);
    await signIn();
    await db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(plan(true))]);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.category_budget_summary where category_id='${target}' and month=(${month}-interval '1 month')::date`)).rows[0].is_target).toBe(false);
    expect(await scalar(`select remaining as value from public.category_budget_summary where category_id='${target}' and month=(${month}-interval '1 month')::date`)).toBe(-100);
    expect(await balance()).toBe(-100);
    expect(await scalar(`select budget_amount as value from public.category_budget_summary where category_id='${target}' and month=(${month}-interval '1 month')::date`)).toBe(500);
  });
  it('keeps target choices when legacy clients omit the checkbox and when defaults create a new month',async()=>{
    const allocations=plan(true).map(({is_target,...row})=>row);
    await db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(allocations)]);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.categories where id='${target}'`)).rows[0].is_target).toBe(true);
    await db.exec('reset role');await db.exec(`delete from public.budget_months where month=${month}`);await signIn();
    await db.exec('select public.ensure_current_month()');
    expect((await db.query<{is_target:boolean}>(`select is_target from public.category_budget_summary where category_id='${target}' and month=${month}`)).rows[0].is_target).toBe(true);
  });
  it('saves extra contributions without an overspending flag but still reduces card credit',async()=>{
    const result=(await db.query<{result:{is_target:boolean;over_budget:boolean;remaining:number}}>(`select public.save_expense(gen_random_uuid(),50,'${target}','flying_blue',${today},null) as result`)).rows[0].result;
    expect(result.is_target).toBe(true);expect(result.over_budget).toBe(false);expect(Number(result.remaining)).toBe(-150);
    expect(await scalar('select available_credit as value from public.flying_blue_summary')).toBe(-650);
    await expect(guard(()=>db.exec(`select public.create_category_loan(gen_random_uuid(),'${target}',3,-150)`))).rejects.toThrow(/Going above it/);
  });
  it('prevents a target switch from reinterpreting a loan with remaining adjustments',async()=>{
    await db.exec(`select public.create_category_loan(gen_random_uuid(),'${normal}',2,-100)`);
    await expect(guard(()=>db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(plan(true,true))]))).rejects.toThrow(/Finish or cancel/);
    expect((await db.query<{is_target:boolean}>(`select is_target from public.categories where id='${normal}'`)).rows[0].is_target).toBe(false);
  });
  it('rejects invalid checkbox values atomically',async()=>{
    const allocations=plan(true) as unknown as Record<string,unknown>[];allocations[1].is_target='yes';
    await expect(guard(()=>db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(allocations)]))).rejects.toThrow(/true or false/);
    expect(await balance()).toBe(-100);
  });
  it('preserves isolation of target modes and category data across users',async()=>{
    await signIn(other,'other@example.com');
    expect(await scalar('select count(*) as value from public.category_budget_summary')).toBe(0);
    await expect(guard(()=>db.query('select public.save_salary_setup($1,$2::jsonb)',[1000,JSON.stringify(plan(true,true))]))).rejects.toThrow(/does not belong/);
    await signIn();expect(await balance(1,normal)).toBe(400);
  });
});
