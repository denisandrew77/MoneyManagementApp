import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll,beforeEach,afterEach,afterAll,describe,it,expect } from 'vitest';
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const category='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',gas='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const loanId='cccccccc-cccc-4ccc-8ccc-cccccccccccc',expenseId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const month="date_trunc('month',now() at time zone 'Europe/Bucharest')::date";
const today="(now() at time zone 'Europe/Bucharest')::date";
async function signIn(id=owner,email='owner@example.com'){await db.exec(`reset role;select set_config('request.jwt.claims','${JSON.stringify({sub:id,email})}',false);set role authenticated;`);}
async function scalar(sql:string){return Number((await db.query<{value:string}>(sql)).rows[0].value);}
async function balance(offset=0,cat=category){return scalar(`select remaining as value from public.category_budget_summary where category_id='${cat}' and month=(${month}+interval '${offset} month')::date`);}
async function credit(){return scalar('select available_credit as value from public.flying_blue_summary');}
async function createLoan(months=3,expected=-600,id=loanId){await db.exec(`select public.create_category_loan('${id}','${category}',${months},${expected})`);}
async function guard<T>(operation:()=>Promise<T>){await db.exec('savepoint expected_error');try{const result=await operation();await db.exec('release savepoint expected_error');return result;}catch(error){await db.exec('rollback to savepoint expected_error;release savepoint expected_error');throw error;}}
beforeAll(async()=>{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;grant execute on all functions in schema auth to authenticated,anon;
    insert into auth.users values('${owner}'),('${other}');`);
  for(const file of readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort())await db.exec(readFileSync(`supabase/migrations/${file}`,'utf8'));
  await db.exec(`insert into private.allowed_emails values('owner@example.com'),('other@example.com');
    insert into public.user_settings(user_id,salary) values('${owner}',1000);
    insert into public.categories(id,user_id,name) values('${category}','${owner}','Expenses'),('${gas}','${owner}','Gas');
    insert into public.budget_months(user_id,month,salary_snapshot) values('${owner}',${month},1000);
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${owner}',id,'${category}','fixed',600,600 from public.budget_months;
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${owner}',id,'${gas}','fixed',400,400 from public.budget_months;
    insert into public.expenses(id,user_id,category_id,amount,date,payment_source) values('${expenseId}','${owner}','${category}',1200,${today},'flying_blue');
    insert into public.top_ups(user_id,amount,date) values('${owner}',2000,${today});`);
},30000);
beforeEach(async()=>{await db.exec('begin');await signIn();});
afterEach(async()=>{await db.exec('rollback');await db.exec('reset role');});
afterAll(()=>db.close());
describe('Category loan budget adjustments',()=>{
  it('clears only the selected deficit without changing card credit, salary or expenses',async()=>{
    expect(await balance()).toBe(-600);await createLoan();
    expect(await balance()).toBe(0);expect(await balance(0,gas)).toBe(400);expect(await credit()).toBe(800);
    expect(await scalar('select salary as value from public.user_settings')).toBe(1000);
    expect(await scalar('select sum(amount) as value from public.expenses')).toBe(1200);
    expect(await scalar('select remaining_amount as value from public.category_loan_summary')).toBe(600);
  });
  it('starts next month, charges the principal exactly once, and preserves positive carryover',async()=>{
    await createLoan();
    expect(await scalar(`select count(*) as value from public.category_loan_installments where month<=${month}`)).toBe(0);
    expect(await balance(1)).toBe(400);expect(await balance(2)).toBe(800);expect(await balance(3)).toBe(1200);
    expect(await scalar('select sum(amount) as value from public.category_loan_installments')).toBe(600);
    expect(await scalar('select sum(amount) as value from public.category_loan_adjustments')).toBe(0);
  });
  it('makes creation retries idempotent and rejects a duplicate loan against a cleared deficit',async()=>{
    await createLoan();await createLoan();
    expect(await scalar('select count(*) as value from public.category_loans')).toBe(1);
    expect(await scalar('select count(*) as value from public.category_loan_installments')).toBe(3);
    await expect(guard(()=>createLoan(3,-600,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'))).rejects.toThrow(/only for a negative/);
  });
  it('checks stale balances and repayment limits before making any changes',async()=>{
    await expect(guard(()=>createLoan(3,-500))).rejects.toThrow(/balance changed/);
    await expect(guard(()=>createLoan(0))).rejects.toThrow(/1 and 60/);
    await expect(guard(()=>createLoan(61))).rejects.toThrow(/1 and 60/);
    expect(await scalar('select count(*) as value from public.category_loans')).toBe(0);
    await db.exec(`update public.expenses set amount=600.01 where id='${expenseId}'`);
    await expect(guard(()=>createLoan(2,-.01))).rejects.toThrow(/fewer months/);
  });
  it('distributes rounding in exact cents',async()=>{
    await db.exec(`update public.expenses set amount=1200.01 where id='${expenseId}'`);await createLoan(3,-600.01);
    expect(await scalar('select sum(amount) as value from public.category_loan_installments')).toBe(600.01);
    expect(await scalar(`select amount as value from public.category_loan_installments where month=(${month}+interval '1 month')::date`)).toBe(200.01);
    expect(await balance()).toBe(0);
  });
  it('lets new spending become negative separately and respects later plan changes',async()=>{
    await createLoan();
    await db.exec(`select public.save_expense(gen_random_uuid(),100,'${category}','personal',${today},null)`);
    expect(await balance()).toBe(-100);expect(await balance(1)).toBe(300);
    await db.query('select public.save_salary_setup($1,$2::jsonb)',[1200,JSON.stringify([{category_id:category,name:'Expenses',allocation_type:'fixed',allocation_value:800},{category_id:gas,name:'Gas',allocation_type:'fixed',allocation_value:400}])]);
    expect(await balance()).toBe(100);expect(await balance(1)).toBe(700);
    expect(await scalar('select principal as value from public.category_loans')).toBe(600);
  });
  it('keeps repayments when the category is omitted from a future salary plan',async()=>{
    await createLoan();await db.exec('reset role');
    await db.exec(`insert into public.budget_months(user_id,month,salary_snapshot) values('${owner}',(${month}+interval '1 month')::date,1000);
      insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${owner}',id,'${gas}','fixed',1000,1000 from public.budget_months where month=(${month}+interval '1 month')::date;`);
    await signIn();expect(await balance(1)).toBe(-200);expect(await balance(3)).toBe(-600);
  });
  it('recalculates refunds and expense corrections without changing the agreed loan principal',async()=>{
    await createLoan();
    await db.exec(`select public.create_refund(gen_random_uuid(),'${expenseId}',100,false,${today},'personal')`);
    expect(await balance()).toBe(100);
    await db.exec(`select public.edit_transaction('expense','${expenseId}',(select updated_at from public.expenses where id='${expenseId}'),1100,${today},'flying_blue','${category}')`);
    expect(await balance()).toBe(200);expect(await balance(1)).toBe(600);expect(await credit()).toBe(900);
    expect(await scalar('select principal as value from public.category_loans')).toBe(600);
  });
  it('cancels an unstarted loan atomically and restores the original category deficit',async()=>{
    await createLoan();await db.exec(`select public.cancel_category_loan('${loanId}');select public.cancel_category_loan('${loanId}')`);
    expect(await balance()).toBe(-600);expect(await credit()).toBe(800);
    expect(await scalar('select count(*) as value from public.category_loan_adjustments')).toBe(0);
  });
  it('repays early once and removes future deductions without changing card credit',async()=>{
    await createLoan();
    expect(await scalar(`select public.repay_category_loan('${loanId}') as value`)).toBe(600);
    expect(await balance()).toBe(-600);
    expect(await scalar(`select public.repay_category_loan('${loanId}') as value`)).toBe(0);
    expect(await scalar('select remaining_amount as value from public.category_loan_summary')).toBe(0);
    expect(await scalar(`select count(*) as value from public.category_loan_installments where voided_at is null and month>${month}`)).toBe(0);
    expect(await scalar('select sum(amount) as value from public.category_loan_adjustments')).toBe(0);
    expect(await credit()).toBe(800);
  });
  it('keeps repayments in the category even if a later plan omits that category',async()=>{
    await createLoan();await db.exec('reset role');
    await db.exec(`insert into public.budget_months(user_id,month,salary_snapshot) values('${owner}',(${month}+interval '1 month')::date,1000);
      insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${owner}',id,'${gas}','fixed',1000,1000 from public.budget_months where month=(${month}+interval '1 month')::date;`);
    await signIn();expect(await balance(1)).toBe(-200);expect(await balance(2)).toBe(-400);
  });
  it('applies refunds and corrections without cancelling or duplicating the loan',async()=>{
    await createLoan();
    await db.exec(`insert into public.refunds(expense_id,amount,date,destination) values('${expenseId}',200,${today},'personal')`);
    expect(await balance()).toBe(200);expect(await balance(1)).toBe(600);expect(await credit()).toBe(800);
    expect(await scalar('select principal as value from public.category_loans')).toBe(600);
  });
  it('retains past deductions during early repayment and forbids retroactive cancellation',async()=>{
    await db.exec('reset role');
    await db.exec(`delete from public.expenses;
      insert into public.budget_months(user_id,month,salary_snapshot) values('${owner}',(${month}-interval '1 month')::date,1000);
      insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount)
      select '${owner}',id,'${category}','fixed',600,600 from public.budget_months where month=(${month}-interval '1 month')::date;
      insert into public.expenses(user_id,category_id,amount,date,payment_source) values('${owner}','${category}',1200,(${month}-interval '1 month')::date,'personal');
      insert into public.category_loans(id,user_id,category_id,principal,loan_month,repayment_months) values('${loanId}','${owner}','${category}',600,(${month}-interval '1 month')::date,3);
      insert into public.category_loan_installments(user_id,loan_id,month,amount) select '${owner}','${loanId}',(${month}+n*interval '1 month')::date,200 from generate_series(0,2) n;`);
    await signIn();expect(await balance()).toBe(400);
    await expect(guard(()=>db.exec(`select public.cancel_category_loan('${loanId}')`))).rejects.toThrow(/deductions have already started/);
    expect(await scalar(`select public.repay_category_loan('${loanId}') as value`)).toBe(400);
    expect(await balance()).toBe(0);expect(await balance(-1)).toBe(0);
    expect(await scalar('select deducted_amount as value from public.category_loan_summary')).toBe(600);
  });
  it('isolates loan data and restricts every mutation to its owner',async()=>{
    await createLoan();await signIn(other,'other@example.com');
    expect(await scalar('select count(*) as value from public.category_loan_summary')).toBe(0);
    expect(await scalar('select count(*) as value from public.category_loan_installments')).toBe(0);
    await expect(guard(()=>db.exec(`select public.cancel_category_loan('${loanId}')`))).rejects.toThrow(/not found/);
    await expect(guard(()=>db.exec(`select public.repay_category_loan('${loanId}')`))).rejects.toThrow(/not found/);
    await expect(guard(()=>createLoan(3,-600,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'))).rejects.toThrow(/negative category/);
    await signIn();await expect(guard(()=>db.exec(`update public.category_loans set principal=1 where id='${loanId}'`))).rejects.toThrow(/permission/);
    await signIn(owner,'unapproved@example.com');
    expect(await scalar('select count(*) as value from public.category_loan_summary')).toBe(0);
    await expect(guard(()=>db.exec(`select public.repay_category_loan('${loanId}')`))).rejects.toThrow(/Access denied/);
    await db.exec('reset role;set role anon');
    await expect(guard(()=>db.exec('select * from public.category_loans'))).rejects.toThrow(/permission/);
    await expect(guard(()=>db.exec(`select public.cancel_category_loan('${loanId}')`))).rejects.toThrow(/permission/);
  });
});
