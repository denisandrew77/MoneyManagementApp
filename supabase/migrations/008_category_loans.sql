-- Run after 001–007. Internal budget loans never alter bank/card credit.
begin;
create table if not exists public.category_loans (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null,
  principal numeric(14,2) not null check(principal>0),
  loan_month date not null check(extract(day from loan_month)=1),
  repayment_months integer not null check(repayment_months between 1 and 60),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  unique(user_id,id),
  foreign key(user_id,category_id) references public.categories(user_id,id)
);
create table if not exists public.category_loan_installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  loan_id uuid not null,
  month date not null check(extract(day from month)=1),
  amount numeric(14,2) not null check(amount>0),
  kind text not null default 'scheduled' check(kind in ('scheduled','early_repayment')),
  voided_at timestamptz,
  foreign key(user_id,loan_id) references public.category_loans(user_id,id) on delete cascade,
  unique(loan_id,month,kind)
);
create index if not exists category_loans_user_category on public.category_loans(user_id,category_id,loan_month);
create index if not exists category_loan_installments_user_month on public.category_loan_installments(user_id,month);
alter table public.category_loans enable row level security;
alter table public.category_loan_installments enable row level security;
drop policy if exists own_loans on public.category_loans;
create policy own_loans on public.category_loans for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
drop policy if exists own_installments on public.category_loan_installments;
create policy own_installments on public.category_loan_installments for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
revoke all on public.category_loans,public.category_loan_installments from anon,authenticated;
grant select on public.category_loans,public.category_loan_installments to authenticated;

create or replace view public.category_loan_adjustments with(security_invoker=true) as
select user_id,category_id,loan_month as month,principal::numeric as amount
from public.category_loans where cancelled_at is null
union all
select i.user_id,l.category_id,i.month,(-i.amount)::numeric
from public.category_loan_installments i join public.category_loans l on l.user_id=i.user_id and l.id=i.loan_id
where l.cancelled_at is null and i.voided_at is null;
revoke all on public.category_loan_adjustments from anon,authenticated;
grant select on public.category_loan_adjustments to authenticated;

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
    coalesce(l.adjustment,0)::numeric as loan_adjustment,b.id is not null as is_allocated
  from category_starts c
  cross join lateral generate_series(c.first_month,
    greatest(date_trunc('month',now() at time zone 'Europe/Bucharest')::date,
      (select max(month) from public.budget_months where user_id=c.user_id),
      (select max(month) from public.category_loan_adjustments where user_id=c.user_id)),interval '1 month') g(month)
  left join lateral (select id from public.budget_months where user_id=c.user_id and month<=g.month::date order by month desc limit 1) m on true
  left join public.monthly_category_budgets b on b.user_id=c.user_id and b.category_id=c.category_id and b.budget_month_id=m.id
  left join monthly_spending e on e.user_id=c.user_id and e.category_id=c.category_id and e.month=g.month::date
  left join monthly_refunds r on r.user_id=c.user_id and r.category_id=c.category_id and r.month=g.month::date
  left join monthly_loans l on l.user_id=c.user_id and l.category_id=c.category_id and l.month=g.month::date
),
balances(user_id,category_id,month,budget_amount,net_spent,remaining,carry_in,is_allocated,loan_adjustment) as (
  select user_id,category_id,month,budget_amount,net_spent,
    (budget_amount+loan_adjustment-net_spent)::numeric,0::numeric,is_allocated,loan_adjustment
  from monthly_values where month=first_month
  union all
  select v.user_id,v.category_id,v.month,v.budget_amount,v.net_spent,
    (v.budget_amount+p.remaining+v.loan_adjustment-v.net_spent)::numeric,
    p.remaining::numeric,v.is_allocated,v.loan_adjustment
  from balances p join monthly_values v on v.user_id=p.user_id and v.category_id=p.category_id and v.month=(p.month+interval '1 month')::date
)
select b.user_id,b.month,b.category_id,c.name as category_name,b.budget_amount::numeric(14,2) as budget_amount,b.net_spent,b.remaining,
  b.carry_in,(b.budget_amount+b.carry_in+b.loan_adjustment)::numeric as available_budget,b.loan_adjustment
from balances b join public.categories c on c.id=b.category_id and c.user_id=b.user_id
where b.is_allocated or b.carry_in<>0 or b.net_spent<>0 or b.loan_adjustment<>0;
grant select on public.category_budget_summary to authenticated;

create or replace view public.category_loan_summary with(security_invoker=true) as
select l.*,c.name as category_name,c.icon as category_icon,
  (l.loan_month+interval '1 month')::date as first_repayment_month,
  case when l.cancelled_at is not null then 0 else coalesce(sum(i.amount) filter(where i.voided_at is null and i.month>date_trunc('month',now() at time zone 'Europe/Bucharest')::date),0) end::numeric as remaining_amount,
  case when l.cancelled_at is not null then 0 else coalesce(sum(i.amount) filter(where i.voided_at is null and i.month<=date_trunc('month',now() at time zone 'Europe/Bucharest')::date),0) end::numeric as deducted_amount
from public.category_loans l join public.categories c on c.user_id=l.user_id and c.id=l.category_id
left join public.category_loan_installments i on i.user_id=l.user_id and i.loan_id=l.id
group by l.id,c.id,c.name,c.icon;
revoke all on public.category_loan_summary from anon,authenticated;
grant select on public.category_loan_summary to authenticated;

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

create or replace function public.cancel_category_loan(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); loan public.category_loans;
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select * into loan from public.category_loans where user_id=uid and id=p_id for update;
  if not found then raise exception 'Loan not found'; end if;
  if loan.cancelled_at is not null then return; end if;
  if exists(select 1 from public.category_loan_installments where user_id=uid and loan_id=p_id and voided_at is null and month<=date_trunc('month',now() at time zone 'Europe/Bucharest')::date) then raise exception 'Repay the remaining amount early instead; deductions have already started'; end if;
  update public.category_loans set cancelled_at=now() where user_id=uid and id=p_id;
end; $$;

create or replace function public.repay_category_loan(p_id uuid) returns numeric
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); loan public.category_loans; remaining_amount numeric;
  this_month date:=date_trunc('month',now() at time zone 'Europe/Bucharest')::date;
begin
  if not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select * into loan from public.category_loans where user_id=uid and id=p_id for update;
  if not found then raise exception 'Loan not found'; end if;
  if loan.cancelled_at is not null then raise exception 'This loan was cancelled'; end if;
  select coalesce(sum(amount),0) into remaining_amount from public.category_loan_installments where user_id=uid and loan_id=p_id and voided_at is null and month>this_month;
  if remaining_amount=0 then return 0; end if;
  update public.category_loan_installments set voided_at=now() where user_id=uid and loan_id=p_id and voided_at is null and month>this_month;
  insert into public.category_loan_installments(user_id,loan_id,month,amount,kind) values(uid,p_id,this_month,remaining_amount,'early_repayment');
  return remaining_amount;
end; $$;
revoke all on function public.create_category_loan(uuid,uuid,integer,numeric),public.cancel_category_loan(uuid),public.repay_category_loan(uuid) from public,anon;
grant execute on function public.create_category_loan(uuid,uuid,integer,numeric),public.cancel_category_loan(uuid),public.repay_category_loan(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
