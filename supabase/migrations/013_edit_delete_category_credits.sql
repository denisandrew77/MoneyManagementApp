-- Run after 001–012. Allow owner edits/deletions with stale-record protection.
begin;
alter table public.category_credits add column if not exists updated_at timestamptz not null default now();
drop trigger if exists touch_transaction on public.category_credits;
create trigger touch_transaction before update on public.category_credits for each row execute function private.touch_transaction();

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
select 'category_credit',a.id,a.user_id,a.date,a.amount,'category_budget',a.category_id,c.name,null::text,a.created_at,a.updated_at,
  null::uuid,null::date,null::numeric,null::text,0::numeric,0::numeric,0::bigint,null::date
from public.category_credits a join public.categories c on c.id=a.category_id and c.user_id=a.user_id;

create or replace function public.edit_category_credit(
  p_id uuid,p_expected_updated_at timestamptz,p_category_id uuid,p_amount numeric,p_date date
) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.category_credits;
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select * into existing from public.category_credits where id=p_id and user_id=uid for update;
  if not found then raise exception 'Money addition not found'; end if;
  if p_expected_updated_at is null or existing.updated_at<>p_expected_updated_at then raise exception 'This record changed. Close and reopen it before saving'; end if;
  if p_amount is null or p_amount::text='NaN' or p_amount<=0 or p_amount>999999999999.99 or p_amount<>round(p_amount,2) then raise exception 'Enter a positive amount with at most two decimals'; end if;
  if p_date is null or p_date>(now() at time zone 'Europe/Bucharest')::date then raise exception 'Choose today or an earlier date'; end if;
  if not exists(select 1 from public.categories where user_id=uid and id=p_category_id and (not is_archived or id=existing.category_id)) then raise exception 'Choose one of your active categories'; end if;
  if not exists(select 1 from public.category_budget_summary where user_id=uid and category_id=p_category_id and month=date_trunc('month',p_date)::date) then raise exception 'This category has no budget in the selected month'; end if;
  update public.category_credits set category_id=p_category_id,amount=p_amount,date=p_date where user_id=uid and id=p_id;
end; $$;

create or replace function public.delete_category_credit(p_id uuid,p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.category_credits;
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select * into existing from public.category_credits where id=p_id and user_id=uid for update;
  if not found then raise exception 'Money addition not found'; end if;
  if p_expected_updated_at is null or existing.updated_at<>p_expected_updated_at then raise exception 'This record changed. Close and reopen it before deleting'; end if;
  delete from public.category_credits where user_id=uid and id=p_id;
end; $$;
revoke all on function public.edit_category_credit(uuid,timestamptz,uuid,numeric,date),public.delete_category_credit(uuid,timestamptz) from public,anon;
grant execute on function public.edit_category_credit(uuid,timestamptz,uuid,numeric,date),public.delete_category_credit(uuid,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
