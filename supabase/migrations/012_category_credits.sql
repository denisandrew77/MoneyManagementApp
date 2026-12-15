-- Run after 001–011. Category credits increase category budgets only.
begin;
create table if not exists public.category_credits (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null,
  amount numeric(14,2) not null check(amount>0),
  date date not null,
  created_at timestamptz not null default now(),
  foreign key(user_id,category_id) references public.categories(user_id,id)
);
create index if not exists category_credits_owner_category_date on public.category_credits(user_id,category_id,date);
alter table public.category_credits enable row level security;
drop policy if exists own_category_credits on public.category_credits;
create policy own_category_credits on public.category_credits for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
revoke all on public.category_credits from public,anon,authenticated;
grant select on public.category_credits to authenticated;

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
monthly_credits as (
  select user_id,category_id,date_trunc('month',date)::date as month,sum(amount) as credit
  from public.category_credits group by user_id,category_id,date_trunc('month',date)::date
),
monthly_values as (
  select c.user_id,c.category_id,g.month::date as month,c.first_month,
    coalesce(b.budget_amount,0)::numeric as budget_amount,coalesce(a.credit,0)::numeric as category_credit,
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
  left join monthly_credits a on a.user_id=c.user_id and a.category_id=c.category_id and a.month=g.month::date
  left join monthly_spending e on e.user_id=c.user_id and e.category_id=c.category_id and e.month=g.month::date
  left join monthly_refunds r on r.user_id=c.user_id and r.category_id=c.category_id and r.month=g.month::date
  left join monthly_loans l on l.user_id=c.user_id and l.category_id=c.category_id and l.month=g.month::date
),
balances(user_id,category_id,month,budget_amount,net_spent,remaining,carry_in,is_allocated,loan_adjustment,is_target,category_credit) as (
  select user_id,category_id,month,budget_amount,net_spent,
    (budget_amount+category_credit+loan_adjustment-net_spent)::numeric,0::numeric,is_allocated,loan_adjustment,is_target,category_credit
  from monthly_values where month=first_month
  union all
  select v.user_id,v.category_id,v.month,v.budget_amount,v.net_spent,
    (v.budget_amount+v.category_credit+(case when v.is_target or p.is_target then greatest(p.remaining,0) else p.remaining end)+v.loan_adjustment-v.net_spent)::numeric,
    (case when v.is_target or p.is_target then greatest(p.remaining,0) else p.remaining end)::numeric,v.is_allocated,v.loan_adjustment,v.is_target,v.category_credit
  from balances p join monthly_values v on v.user_id=p.user_id and v.category_id=p.category_id and v.month=(p.month+interval '1 month')::date
)
select b.user_id,b.month,b.category_id,c.name as category_name,b.budget_amount::numeric(14,2) as budget_amount,b.net_spent,b.remaining,
  b.carry_in,(b.budget_amount+b.category_credit+b.carry_in+b.loan_adjustment)::numeric as available_budget,b.loan_adjustment,b.is_target,b.category_credit
from balances b join public.categories c on c.id=b.category_id and c.user_id=b.user_id
where b.is_allocated or b.carry_in<>0 or b.net_spent<>0 or b.loan_adjustment<>0 or b.category_credit<>0;

create or replace function public.save_category_credit(p_id uuid,p_category_id uuid,p_amount numeric,p_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.category_credits; category_remaining numeric; category_target boolean;
  today date:=(now() at time zone 'Europe/Bucharest')::date;
  this_month date:=date_trunc('month',today)::date;
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_id is null or p_amount is null or p_amount::text='NaN' or p_amount<=0 or p_amount>999999999999.99 or p_amount<>round(p_amount,2) then raise exception 'Enter a positive amount with at most two decimals'; end if;
  if p_date is null or p_date<this_month or p_date>today then raise exception 'Choose a date in the current month, up to today'; end if;
  if not exists(select 1 from public.categories where user_id=uid and id=p_category_id and not is_archived) then raise exception 'Choose one of your active categories'; end if;
  perform public.ensure_current_month();
  if not exists(select 1 from public.category_budget_summary where user_id=uid and category_id=p_category_id and month=this_month) then raise exception 'Set up a budget for this category first'; end if;
  select * into existing from public.category_credits where id=p_id;
  if found then
    if existing.user_id<>uid then raise exception 'Credit ID is unavailable'; end if;
    if existing.category_id<>p_category_id or existing.amount<>p_amount or existing.date<>p_date then raise exception 'This addition was already saved with different details. Start a new addition'; end if;
  else
    insert into public.category_credits(id,user_id,category_id,amount,date) values(p_id,uid,p_category_id,p_amount,p_date);
  end if;
  select remaining,is_target into category_remaining,category_target from public.category_budget_summary where user_id=uid and category_id=p_category_id and month=this_month;
  return jsonb_build_object('remaining',category_remaining,'is_target',category_target);
end; $$;
revoke all on function public.save_category_credit(uuid,uuid,numeric,date) from public,anon;
grant execute on function public.save_category_credit(uuid,uuid,numeric,date) to authenticated;

create or replace view public.transaction_history with(security_invoker=true) as
with refund_totals as (
  select user_id,expense_id,sum(amount) as refunded_amount,count(*) as refund_count,min(date) as first_refund_date
  from public.refunds group by user_id,expense_id
), purchases as (
  select e.*,c.name as category_name,coalesce(r.refunded_amount,0) as refunded_amount,
    coalesce(r.refund_count,0) as refund_count,r.first_refund_date
  from public.expenses e join public.categories c on c.id=e.category_id and c.user_id=e.user_id
  left join refund_totals r on r.expense_id=e.id and r.user_id=e.user_id
)
select 'expense'::text as kind,e.id,e.user_id,e.date,e.amount,e.payment_source as account,e.category_id,e.category_name,
  e.description,e.created_at,e.updated_at,e.id as expense_id,e.date as expense_date,e.amount as expense_amount,
  e.payment_source as expense_account,e.refunded_amount,(e.amount-e.refunded_amount) as remaining_refundable,e.refund_count,e.first_refund_date
from purchases e
union all
select 'top_up',t.id,t.user_id,t.date,t.amount,'flying_blue',null::uuid,null::text,t.description,t.created_at,t.updated_at,
  null::uuid,null::date,null::numeric,null::text,0::numeric,0::numeric,0::bigint,null::date
from public.top_ups t
union all
select 'refund',r.id,r.user_id,r.date,r.amount,r.destination,e.category_id,e.category_name,r.description,r.created_at,r.updated_at,
  e.id,e.date,e.amount,e.payment_source,e.refunded_amount,(e.amount-e.refunded_amount),e.refund_count,e.first_refund_date
from public.refunds r join purchases e on e.id=r.expense_id and e.user_id=r.user_id
union all
select 'credit_deduction',d.id,d.user_id,d.date,d.amount,'flying_blue',null::uuid,null::text,null::text,d.created_at,d.created_at,
  null::uuid,null::date,null::numeric,null::text,0::numeric,0::numeric,0::bigint,null::date
from public.credit_deductions d
union all
select 'category_credit',a.id,a.user_id,a.date,a.amount,'category_budget',a.category_id,c.name,null::text,a.created_at,a.created_at,
  null::uuid,null::date,null::numeric,null::text,0::numeric,0::numeric,0::bigint,null::date
from public.category_credits a join public.categories c on c.id=a.category_id and c.user_id=a.user_id;
notify pgrst,'reload schema';
commit;
