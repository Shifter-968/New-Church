begin;

alter table public.plans
  add column if not exists paddle_monthly_price_id text,
  add column if not exists paddle_annual_price_id text;

alter table public.organization_plan_assignments
  add column if not exists paddle_billing_interval text;

update public.plans set
  paddle_monthly_price_id = coalesce(paddle_monthly_price_id,paddle_price_id);

update public.plans set
  max_storage_gb = case lower(trim(name))
    when 'community' then 5
    when 'growth' then 25
    when 'pro' then 100
    else max_storage_gb
  end,
  max_ai_tokens_per_month = case lower(trim(name))
    when 'community' then 1660000
    when 'growth' then 7200000
    when 'pro' then 16000000
    else max_ai_tokens_per_month
  end,
  price = case lower(trim(name))
    when 'community' then 53.99
    when 'growth' then 64.99
    when 'pro' then 94.99
    else price
  end,
  currency = 'USD',
  free_trial_days = 30,
  grace_period_days = case lower(trim(name))
    when 'community' then 3
    when 'growth' then 6
    when 'pro' then 10
    else grace_period_days
  end
where lower(trim(name)) in ('community','growth','pro');

create or replace function public.assert_church_plan_limit(
  target_org uuid,
  limit_name text
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  plan_row public.plans%rowtype;
  used_count bigint;
begin
  perform public.assert_church_plan_allows_write(target_org);

  select p.* into plan_row
  from public.organization_plan_assignments a
  join public.plans p on p.id=a.plan_id
  where a.organization_id=target_org and p.is_active;

  if not found then return; end if;

  if limit_name='branches' then
    select count(*) into used_count from public.branches where organization_id=target_org;
    if plan_row.max_branches is not null and used_count >= plan_row.max_branches then
      raise exception 'Branch limit reached for the % plan.', plan_row.name;
    end if;
  elsif limit_name='members' then
    select count(*) into used_count from public.members where organization_id=target_org and status='active';
    if plan_row.max_members is not null and used_count >= plan_row.max_members then
      raise exception 'Member limit reached for the % plan.', plan_row.name;
    end if;
  elsif limit_name='users' then
    select count(distinct user_id) into used_count
    from public.assignments where organization_id=target_org and active;
    if plan_row.max_users is not null and used_count >= plan_row.max_users then
      raise exception 'Account limit reached for the % plan.', plan_row.name;
    end if;
  elsif limit_name='visitors' then
    select count(*) into used_count from public.visitors where organization_id=target_org;
    if plan_row.max_visitors is not null and used_count >= plan_row.max_visitors then
      raise exception 'Visitor limit reached for the % plan.', plan_row.name;
    end if;
  end if;
end
$$;
revoke all on function public.assert_church_plan_limit(uuid,text) from public,anon;
grant execute on function public.assert_church_plan_limit(uuid,text) to authenticated;

create or replace function public.enforce_church_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op='DELETE' then return old; end if;
  if tg_table_name='members' and tg_op='UPDATE' and
     ((old.status='active' and new.status='active') or (old.status='active' and new.status!='active')) then return new; end if;
  if tg_table_name='assignments' and tg_op='UPDATE' and old.active then return new; end if;
  if tg_table_name='branches' then
    perform public.assert_church_plan_limit(new.organization_id,'branches');
  elsif tg_table_name='members' then
    perform public.assert_church_plan_limit(new.organization_id,'members');
  elsif tg_table_name='visitors' then
    perform public.assert_church_plan_limit(new.organization_id,'visitors');
  elsif tg_table_name='assignments' then
    perform public.assert_church_plan_limit(new.organization_id,'users');
  end if;
  return new;
end
$$;
revoke all on function public.enforce_church_plan_limit() from public,anon,authenticated;

drop trigger if exists enforce_plan_limit_members on public.members;
create trigger enforce_plan_limit_members before insert or update of status
  on public.members for each row execute function public.enforce_church_plan_limit();

drop trigger if exists enforce_plan_limit_branches on public.branches;
create trigger enforce_plan_limit_branches before insert
  on public.branches for each row execute function public.enforce_church_plan_limit();

drop trigger if exists enforce_plan_limit_visitors on public.visitors;
create trigger enforce_plan_limit_visitors before insert
  on public.visitors for each row execute function public.enforce_church_plan_limit();

drop trigger if exists enforce_plan_limit_assignments on public.assignments;
create trigger enforce_plan_limit_assignments before insert or update of active
  on public.assignments for each row execute function public.enforce_church_plan_limit();

create or replace function public.church_storage_usage(target_org uuid)
returns table(used_bytes bigint, limit_bytes bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare storage_limit_gb integer;
begin
  if auth.uid() is null or not public.has_org_access(target_org) then
    raise exception 'Church access required.';
  end if;
  select p.max_storage_gb into storage_limit_gb
  from public.organization_plan_assignments a
  join public.plans p on p.id=a.plan_id
  where a.organization_id=target_org and p.is_active;

  return query
  select coalesce((
    select sum(coalesce((o.metadata->>'size')::bigint,0))
    from public.sermons s
    join storage.objects o on o.bucket_id='sermons' and o.name=s.id::text
    where s.organization_id=target_org
  ),0)
  + coalesce((
    select sum(coalesce((o.metadata->>'size')::bigint,0))
    from public.leadership_deadlines d
    join public.leadership_reports r on r.deadline_id=d.id
    join storage.objects o on o.bucket_id='leadership-reports' and o.name=r.id::text
    where d.organization_id=target_org
  ),0),
  case when storage_limit_gb is null then null else storage_limit_gb::bigint * 1024 * 1024 * 1024 end;
end
$$;
revoke all on function public.church_storage_usage(uuid) from public,anon;
grant execute on function public.church_storage_usage(uuid) to authenticated;

create or replace function public.assert_storage_capacity(target_org uuid, additional_bytes bigint)
returns void language plpgsql security definer set search_path = ''
as $$
declare used_bytes bigint; limit_bytes bigint;
begin
  if additional_bytes is null or additional_bytes < 0 then
    raise exception 'Invalid storage upload size.';
  end if;
  perform public.assert_church_plan_allows_write(target_org);
  select u.used_bytes,u.limit_bytes into used_bytes,limit_bytes
  from public.church_storage_usage(target_org) u;
  if limit_bytes is not null and used_bytes + additional_bytes > limit_bytes then
    raise exception 'Storage limit reached for this church plan.';
  end if;
end
$$;
revoke all on function public.assert_storage_capacity(uuid,bigint) from public,anon;
grant execute on function public.assert_storage_capacity(uuid,bigint) to authenticated;

commit;
