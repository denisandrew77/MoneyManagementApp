-- Run after 001–008. Optional per-category targets for savings, giving, or any category.
-- The mode is saved per month; previous salary/allowance snapshots are preserved.
begin;
alter table public.categories add column if not exists is_target boolean not null default false;
alter table public.monthly_category_budgets add column if not exists is_target boolean not null default false;
create or replace function private.guard_category_target() returns trigger language plpgsql set search_path='' as $$
begin
  if new.is_target and not old.is_target and exists(
    select 1 from public.category_loan_adjustments where user_id=new.user_id and category_id=new.id
      and month>=date_trunc('month',now() at time zone 'Europe/Bucharest')::date
  ) then raise exception 'Finish or cancel this category loan before enabling a target'; end if;
  return new;
end; $$;
drop trigger if exists guard_category_target on public.categories;
create trigger guard_category_target before update of is_target on public.categories for each row execute function private.guard_category_target();
create or replace function public.save_budget_plan(p_salary numeric, p_allocations jsonb, p_opening_credit numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); item jsonb; category uuid; kind text; val numeric; amount numeric; total numeric := 0;
  month_id uuid; this_month date := date_trunc('month', now() at time zone 'Europe/Bucharest')::date;
  item_count integer; seen uuid[] := '{}'; difference numeric;
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_salary is null or p_salary <= 0 or p_salary <> round(p_salary,2) then raise exception 'Salary must be positive, with at most two decimals'; end if;
  if jsonb_typeof(p_allocations) <> 'array' or jsonb_array_length(p_allocations) = 0 or p_allocations is null then raise exception 'Provide category allocations'; end if;
  item_count := jsonb_array_length(p_allocations);
  -- Validate the unrounded allocation total first; only a rounding remainder may be adjusted.
  for item in select * from jsonb_array_elements(p_allocations) loop
    category := (item->>'category_id')::uuid; kind := item->>'allocation_type'; val := (item->>'allocation_value')::numeric;
    if category is null or category = any(seen) or not exists(select 1 from public.categories where id = category and user_id = uid and not is_archived) then raise exception 'Invalid or duplicate category'; end if;
    seen := array_append(seen,category);
    if kind is null or kind not in ('percentage','fixed') or val is null or val <= 0 or val <> round(val,4) or (kind = 'percentage' and val > 100) or (kind = 'fixed' and val <> round(val,2)) then raise exception 'Invalid allocation'; end if;
    total := total + case when kind = 'percentage' then p_salary * val / 100 else val end;
  end loop;
  if abs(total - p_salary) > 0.000001 then raise exception 'Allocations must equal the full salary'; end if;
  insert into public.user_settings(user_id,salary,opening_flying_blue_credit)
    values(uid,p_salary,coalesce(p_opening_credit,0))
    on conflict(user_id) do update set salary = excluded.salary, opening_flying_blue_credit = coalesce(p_opening_credit,public.user_settings.opening_flying_blue_credit);
  insert into public.budget_months(user_id,month,salary_snapshot) values(uid,this_month,p_salary)
    on conflict(user_id,month) do update set salary_snapshot = excluded.salary_snapshot returning id into month_id;
  -- Do not remove the budget of a category with activity in the current month.
  if exists(select 1 from public.expenses e where e.user_id = uid and not(e.category_id = any(seen)) and e.date >= this_month and e.date < (this_month + interval '1 month'))
    or exists(select 1 from public.refunds r join public.expenses e on e.id = r.expense_id where r.user_id = uid and not(e.category_id = any(seen)) and r.date >= this_month and r.date < (this_month + interval '1 month'))
    then raise exception 'Keep categories with current-month activity in the plan'; end if;
  delete from public.budget_rules where user_id = uid;
  delete from public.monthly_category_budgets where budget_month_id = month_id;
  total := 0;
  for item in select * from jsonb_array_elements(p_allocations) loop
    category := (item->>'category_id')::uuid; kind := item->>'allocation_type'; val := (item->>'allocation_value')::numeric;
    amount := round(case when kind = 'percentage' then p_salary * val / 100 else val end,2);
    total := total + amount;
    insert into public.budget_rules(user_id,category_id,allocation_type,allocation_value) values(uid,category,kind,val);
    insert into public.monthly_category_budgets(user_id,budget_month_id,category_id,allocation_type,allocation_value,budget_amount,is_target) values(uid,month_id,category,kind,val,amount,(select is_target from public.categories where user_id=uid and id=category));
  end loop;
  difference := p_salary - total;
  -- Apply cent rounding to the largest category, deterministically.
  update public.monthly_category_budgets set budget_amount = budget_amount + difference
    where id = (select id from public.monthly_category_budgets where budget_month_id = month_id order by budget_amount desc,category_id limit 1);
end; $$;

create or replace function public.save_salary_setup(
  p_salary numeric,
  p_allocations jsonb,
  p_opening_credit numeric default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid := auth.uid(); item jsonb; category uuid; category_name text; category_icon text; category_target boolean;
  allocations jsonb := '[]'::jsonb; names text[] := '{}'; position integer := 0;
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then raise exception 'Provide category allocations'; end if;
  if jsonb_array_length(p_allocations) = 0 then raise exception 'Provide category allocations'; end if;
  if p_opening_credit is not null and p_opening_credit <> round(p_opening_credit,2) then raise exception 'Starting credit must have at most two decimals'; end if;
  for item in select * from jsonb_array_elements(p_allocations) loop
    category := nullif(item->>'category_id','')::uuid;
    category_name := trim(item->>'name');
    if category_name is null or length(category_name) not between 1 and 80 then raise exception 'Each category needs a name of 1 to 80 characters'; end if;
    if lower(category_name) = any(names) then raise exception 'Category names must be unique'; end if;
    names := array_append(names,lower(category_name));
    if item ? 'is_target' and jsonb_typeof(item->'is_target') <> 'boolean' then raise exception 'Target setting must be true or false'; end if;
    if item ? 'is_target' and item->'is_target' = 'null'::jsonb then raise exception 'Target setting must be true or false'; end if;
    category_target := case when item ? 'is_target' then (item->>'is_target')::boolean else null end;
    category_icon := item->>'icon';
    if item ? 'icon' and (category_icon is null or not (category_icon = any(array['wallet','receipt','fuel','savings','groceries','food','home','car','travel','health','education','gifts','entertainment','clothing','phone','work','fitness','coffee','pets','other']))) then raise exception 'Choose a supported category icon'; end if;
    if category is null then
      -- Reuse an existing unused category when its name is entered again.
      select id into category from public.categories where user_id = uid and lower(name) = lower(category_name) order by created_at,id limit 1;
      if category is null then
        insert into public.categories(user_id,name,sort_order) values(uid,category_name,position) returning id into category;
      end if;
    end if;
    update public.categories set is_target = coalesce(category_target,is_target), icon = coalesce(category_icon,icon), name = category_name, sort_order = position, is_archived = false where user_id = uid and id = category;
    if not found then raise exception 'Category does not belong to this account'; end if;
    allocations := allocations || jsonb_build_array(jsonb_build_object('category_id',category,'allocation_type',item->>'allocation_type','allocation_value',item->'allocation_value'));
    position := position + 1;
  end loop;
  perform public.save_budget_plan(p_salary,allocations,p_opening_credit);
end; $$;
create or replace view public.category_budget_summary with(security_invoker=true) as
with recursive
category_starts as (
  select b.user_id,b.category_id,min(m.month) as first_month
  from public.monthly_category_budgets b join public.budget_months m on m.id=b.budget_month_id
  group by b.user_id,b.category_id
),
monthly_spending as (
  select user_id,category_id,date_trunc('month',date)::date as month,sum(amount) as spent
  from public.expenses group by user_id,category_id,date_trunc('month',date)::date
),
monthly_refunds as (
  select r.user_id,e.category_id,date_trunc('month',r.date)::date as month,sum(r.amount) as refunded
  from public.refunds r join public.expenses e on e.id=r.expense_id and e.user_id=r.user_id
  group by r.user_id,e.category_id,date_trunc('month',r.date)::date
),
monthly_loans as (
  select user_id,category_id,month,sum(amount) as adjustment from public.category_loan_adjustments
  group by user_id,category_id,month
),
monthly_values as (
  select c.user_id,c.category_id,g.month::date as month,c.first_month,
    coalesce(b.budget_amount,0)::numeric as budget_amount,
    (coalesce(e.spent,0)-coalesce(r.refunded,0))::numeric as net_spent,
    coalesce(l.adjustment,0)::numeric as loan_adjustment,b.id is not null as is_allocated,coalesce(b.is_target,category_mode.is_target,false) as is_target
  from category_starts c
  cross join lateral generate_series(c.first_month,
    greatest(date_trunc('month',now() at time zone 'Europe/Bucharest')::date,
      (select max(month) from public.budget_months where user_id=c.user_id),
      (select max(month) from public.category_loan_adjustments where user_id=c.user_id)),interval '1 month') g(month)
  left join lateral (select id from public.budget_months where user_id=c.user_id and month<=g.month::date order by month desc limit 1) m on true
  left join public.monthly_category_budgets b on b.user_id=c.user_id and b.category_id=c.category_id and b.budget_month_id=m.id
  left join lateral (
    select previous.is_target from public.monthly_category_budgets previous
    join public.budget_months previous_month on previous_month.id=previous.budget_month_id and previous_month.user_id=previous.user_id
    where previous.user_id=c.user_id and previous.category_id=c.category_id and previous_month.month<=g.month::date
    order by previous_month.month desc limit 1
  ) category_mode on true
  left join monthly_spending e on e.user_id=c.user_id and e.category_id=c.category_id and e.month=g.month::date
  left join monthly_refunds r on r.user_id=c.user_id and r.category_id=c.category_id and r.month=g.month::date
  left join monthly_loans l on l.user_id=c.user_id and l.category_id=c.category_id and l.month=g.month::date
),
balances(user_id,category_id,month,budget_amount,net_spent,remaining,carry_in,is_allocated,loan_adjustment,is_target) as (
  select user_id,category_id,month,budget_amount,net_spent,
    (budget_amount+loan_adjustment-net_spent)::numeric,0::numeric,is_allocated,loan_adjustment,is_target
  from monthly_values where month=first_month
  union all
  select v.user_id,v.category_id,v.month,v.budget_amount,v.net_spent,
    (v.budget_amount+(case when v.is_target or p.is_target then greatest(p.remaining,0) else p.remaining end)+v.loan_adjustment-v.net_spent)::numeric,
    (case when v.is_target or p.is_target then greatest(p.remaining,0) else p.remaining end)::numeric,v.is_allocated,v.loan_adjustment,v.is_target
  from balances p join monthly_values v on v.user_id=p.user_id and v.category_id=p.category_id and v.month=(p.month+interval '1 month')::date
)
select b.user_id,b.month,b.category_id,c.name as category_name,b.budget_amount::numeric(14,2) as budget_amount,b.net_spent,b.remaining,
  b.carry_in,(b.budget_amount+b.carry_in+b.loan_adjustment)::numeric as available_budget,b.loan_adjustment,b.is_target
from balances b join public.categories c on c.id=b.category_id and c.user_id=b.user_id
where b.is_allocated or b.carry_in<>0 or b.net_spent<>0 or b.loan_adjustment<>0;
grant select on public.category_budget_summary to authenticated;

create or replace function public.save_expense(
  p_expense_id uuid,p_amount numeric,p_category_id uuid,p_payment_source text,p_date date,p_description text default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid:=auth.uid(); existing public.expenses;
  this_month date:=date_trunc('month',now() at time zone 'Europe/Bucharest')::date;
  today date:=(now() at time zone 'Europe/Bucharest')::date;
  category_remaining numeric; category_target boolean; clean_description text:=nullif(trim(p_description),'');
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_expense_id is null or p_amount is null or p_amount::text='NaN' or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'Enter a positive amount with at most two decimals'; end if;
  if p_payment_source is null or p_payment_source not in ('personal','flying_blue') then raise exception 'Choose Personal or Flying Blue'; end if;
  if p_date is null or p_date<this_month or p_date>today then raise exception 'Choose a date in the current month, up to today'; end if;
  if length(clean_description)>1000 then raise exception 'Description is too long'; end if;
  perform public.ensure_current_month();
  if not exists(select 1 from public.category_budget_summary where user_id=uid and month=this_month and category_id=p_category_id) then raise exception 'Set up a budget for this category first'; end if;
  select * into existing from public.expenses where id=p_expense_id and user_id=uid;
  if found then
    if existing.amount<>p_amount or existing.category_id<>p_category_id or existing.payment_source<>p_payment_source or existing.date<>p_date or existing.description is distinct from clean_description then
      raise exception 'This expense was already saved with different details. Start a new expense';
    end if;
  else
    insert into public.expenses(id,user_id,amount,category_id,payment_source,date,description)
    values(p_expense_id,uid,p_amount,p_category_id,p_payment_source,p_date,clean_description);
  end if;
  select remaining,is_target into category_remaining,category_target from public.category_budget_summary where user_id=uid and month=this_month and category_id=p_category_id;
  return jsonb_build_object('expense_id',p_expense_id,'remaining',category_remaining,'over_budget',category_remaining<0 and not category_target,'is_target',category_target);
end; $$;
create or replace function public.create_category_loan(p_id uuid,p_category_id uuid,p_months integer,p_expected_remaining numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.category_loans; remaining_budget numeric; principal_amount numeric;
  base_cents numeric; extra_cents numeric; n integer;
  this_month date:=date_trunc('month',now() at time zone 'Europe/Bucharest')::date;
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_id is null or p_months is null or p_months not between 1 and 60 then raise exception 'Choose between 1 and 60 months'; end if;
  select * into existing from public.category_loans where user_id=uid and id=p_id;
  if found then
    if existing.cancelled_at is not null or existing.category_id<>p_category_id or existing.repayment_months<>p_months or existing.principal is distinct from -p_expected_remaining then raise exception 'This loan was already saved with different details'; end if;
    return jsonb_build_object('id',existing.id,'principal',existing.principal);
  end if;
  perform public.ensure_current_month();
  select remaining into remaining_budget from public.category_budget_summary where user_id=uid and category_id=p_category_id and month=this_month;
  if remaining_budget is null or remaining_budget>=0 then raise exception 'A loan is available only for a negative category budget'; end if;
  if p_expected_remaining is null or remaining_budget<>p_expected_remaining then raise exception 'The category balance changed. Close and reopen the loan dialog'; end if;
  if exists(select 1 from public.category_budget_summary where user_id=uid and category_id=p_category_id and month=this_month and is_target) then raise exception 'This category is a target. Going above it is not a budget shortfall'; end if;
  principal_amount:=-remaining_budget;
  if principal_amount>999999999999.99 or p_months>principal_amount*100 then raise exception 'Choose fewer months so each repayment is at least 0.01 lei'; end if;
  insert into public.category_loans(id,user_id,category_id,principal,loan_month,repayment_months) values(p_id,uid,p_category_id,principal_amount,this_month,p_months);
  base_cents:=floor(principal_amount*100/p_months);extra_cents:=principal_amount*100-base_cents*p_months;
  for n in 1..p_months loop
    insert into public.category_loan_installments(user_id,loan_id,month,amount)
    values(uid,p_id,(this_month+n*interval '1 month')::date,(base_cents+case when n<=extra_cents then 1 else 0 end)/100);
  end loop;
  return jsonb_build_object('id',p_id,'principal',principal_amount);
end; $$;

revoke all on function public.save_salary_setup(numeric,jsonb,numeric),public.save_budget_plan(numeric,jsonb,numeric),public.save_expense(uuid,numeric,uuid,text,date,text),public.create_category_loan(uuid,uuid,integer,numeric) from public,anon;
grant execute on function public.save_salary_setup(numeric,jsonb,numeric),public.save_budget_plan(numeric,jsonb,numeric),public.save_expense(uuid,numeric,uuid,text,date,text),public.create_category_loan(uuid,uuid,integer,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
