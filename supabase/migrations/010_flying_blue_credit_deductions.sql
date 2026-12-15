-- Run after 001–009. Credit deductions do not change salary or category budgets.
begin;
create table if not exists public.credit_deductions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(14,2) not null check(amount>0),
  date date not null,
  created_at timestamptz not null default now()
);
create index if not exists credit_deductions_user_date on public.credit_deductions(user_id,date);
alter table public.credit_deductions enable row level security;
drop policy if exists own_deductions on public.credit_deductions;
create policy own_deductions on public.credit_deductions for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
revoke all on public.credit_deductions from public,anon,authenticated;
grant select on public.credit_deductions to authenticated;

create or replace view public.flying_blue_summary with(security_invoker=true) as
select s.user_id, s.opening_flying_blue_credit
 + coalesce((select sum(t.amount) from public.top_ups t where t.user_id=s.user_id),0)
 - coalesce((select sum(e.amount) from public.expenses e where e.user_id=s.user_id and e.payment_source='flying_blue'),0)
 + coalesce((select sum(r.amount) from public.refunds r where r.user_id=s.user_id and r.destination='flying_blue'),0)
 - coalesce((select sum(d.amount) from public.credit_deductions d where d.user_id=s.user_id),0) as available_credit
from public.user_settings s;

create or replace function public.save_credit_deduction(p_deduction_id uuid,p_amount numeric,p_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.credit_deductions; credit numeric;
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_deduction_id is null or p_amount is null or p_amount::text='NaN' or p_amount<=0 or p_amount>999999999999.99 or p_amount<>round(p_amount,2) then
    raise exception 'Enter a positive amount with at most two decimals';
  end if;
  if p_date is null or p_date>(now() at time zone 'Europe/Bucharest')::date then raise exception 'Choose today or an earlier date'; end if;
  if not exists(select 1 from public.user_settings where user_id=uid) then raise exception 'Set up your salary and starting credit first'; end if;
  select * into existing from public.credit_deductions where id=p_deduction_id;
  if found then
    if existing.user_id<>uid then raise exception 'Deduction ID is unavailable'; end if;
    if existing.amount<>p_amount or existing.date<>p_date then raise exception 'This deduction was already saved with different details. Start a new deduction'; end if;
  else
    insert into public.credit_deductions(id,user_id,amount,date) values(p_deduction_id,uid,p_amount,p_date);
  end if;
  select available_credit into credit from public.flying_blue_summary where user_id=uid;
  return jsonb_build_object('deduction_id',p_deduction_id,'available_credit',credit);
end; $$;
revoke all on function public.save_credit_deduction(uuid,numeric,date) from public,anon;
grant execute on function public.save_credit_deduction(uuid,numeric,date) to authenticated;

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
from public.credit_deductions d;
notify pgrst,'reload schema';
commit;
