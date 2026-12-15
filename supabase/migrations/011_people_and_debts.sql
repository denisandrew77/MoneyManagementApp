-- Run after 001–010. Money owed by people is tracked separately from budgets/card credit.
begin;
create table if not exists public.debt_people (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check(length(name) between 1 and 80 and name=trim(name)),
  created_at timestamptz not null default now(),
  unique(user_id,id)
);
create unique index if not exists debt_people_owner_name on public.debt_people(user_id,lower(name));
create table if not exists public.personal_debts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  person_id uuid not null,
  amount numeric(14,2) not null check(amount>0),
  date date not null,
  description text check(length(description)<=1000),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(user_id,person_id) references public.debt_people(user_id,id)
);
create index if not exists personal_debts_owner_person_date on public.personal_debts(user_id,person_id,date);
alter table public.debt_people enable row level security;
alter table public.personal_debts enable row level security;
drop policy if exists own_debt_people on public.debt_people;
create policy own_debt_people on public.debt_people for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
drop policy if exists own_personal_debts on public.personal_debts;
create policy own_personal_debts on public.personal_debts for select to authenticated
  using((select public.is_allowed_user()) and user_id=(select auth.uid()));
revoke all on public.debt_people,public.personal_debts from public,anon,authenticated;
grant select on public.debt_people,public.personal_debts to authenticated;

create or replace function public.save_debt_person(p_id uuid,p_name text)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.debt_people; clean_name text:=trim(p_name);
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_id is null or clean_name is null or length(clean_name) not between 1 and 80 then raise exception 'Enter a name between 1 and 80 characters'; end if;
  select * into existing from public.debt_people where id=p_id;
  if found then
    if existing.user_id<>uid then raise exception 'Person ID is unavailable'; end if;
    if existing.name<>clean_name then raise exception 'This person was already saved with a different name'; end if;
    return;
  end if;
  if exists(select 1 from public.debt_people where user_id=uid and lower(name)=lower(clean_name)) then raise exception 'A person with this name already exists'; end if;
  insert into public.debt_people(id,user_id,name) values(p_id,uid,clean_name);
end; $$;

create or replace function public.save_personal_debt(p_id uuid,p_person_id uuid,p_amount numeric,p_date date,p_description text default null)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.personal_debts; note text:=nullif(trim(p_description),'');
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if p_id is null or p_amount is null or p_amount::text='NaN' or p_amount<=0 or p_amount>999999999999.99 or p_amount<>round(p_amount,2) then raise exception 'Enter a positive amount with at most two decimals'; end if;
  if p_date is null or p_date>(now() at time zone 'Europe/Bucharest')::date then raise exception 'Choose today or an earlier date'; end if;
  if length(note)>1000 then raise exception 'Keep the note to 1000 characters'; end if;
  if not exists(select 1 from public.debt_people where user_id=uid and id=p_person_id) then raise exception 'Choose one of your people'; end if;
  select * into existing from public.personal_debts where id=p_id;
  if found then
    if existing.user_id<>uid then raise exception 'Debt ID is unavailable'; end if;
    if existing.person_id<>p_person_id or existing.amount<>p_amount or existing.date<>p_date or existing.description is distinct from note then raise exception 'This debt was already saved with different details'; end if;
    return;
  end if;
  insert into public.personal_debts(id,user_id,person_id,amount,date,description) values(p_id,uid,p_person_id,p_amount,p_date,note);
end; $$;

create or replace function public.close_personal_debt(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not public.is_allowed_user() then raise exception 'Access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  if not exists(select 1 from public.personal_debts where user_id=uid and id=p_id) then raise exception 'Debt not found'; end if;
  update public.personal_debts set closed_at=now() where user_id=uid and id=p_id and closed_at is null;
end; $$;
revoke all on function public.save_debt_person(uuid,text),public.save_personal_debt(uuid,uuid,numeric,date,text),public.close_personal_debt(uuid) from public,anon;
grant execute on function public.save_debt_person(uuid,text),public.save_personal_debt(uuid,uuid,numeric,date,text),public.close_personal_debt(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
