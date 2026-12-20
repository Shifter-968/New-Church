begin;

create or replace function public.church_plan_entitlement(target_org uuid)
returns table (
  status text,
  allowed boolean,
  can_pay boolean,
  plan_name text,
  plan_id uuid,
  paddle_subscription_status text,
  next_payment_due_date date,
  grace_period_end_date date,
  message text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  assignment public.organization_plan_assignments%rowtype;
  plan_row public.plans%rowtype;
  result_status text;
  result_allowed boolean;
begin
  if auth.uid() is null or not public.has_org_access(target_org) then
    raise exception 'Church access required.';
  end if;

  select * into assignment
  from public.organization_plan_assignments
  where organization_id=target_org;

  if not found then
    return query select 'no_plan', false, true, null::text, null::uuid, null::text,
      null::date, null::date,
      'This church has no active plan. Choose a plan and make a payment to continue.'::text;
    return;
  end if;

  select * into plan_row from public.plans where id=assignment.plan_id;
  if not found or not plan_row.is_active then
    return query select 'inactive', false, true, plan_row.name, plan_row.id,
      assignment.paddle_subscription_status,
      assignment.next_payment_due_date, assignment.grace_period_end_date,
      'This church plan is not active. Choose a plan and make a payment to continue.'::text;
    return;
  end if;

  if assignment.trial_end_date is not null and current_date < assignment.trial_end_date then
    result_status := 'trial';
    result_allowed := true;
  elsif assignment.paddle_subscription_status='canceled' then
    result_status := 'canceled';
    result_allowed := assignment.grace_period_end_date is not null
      and current_date <= assignment.grace_period_end_date;
  elsif assignment.paddle_subscription_status in ('active','trialing') then
    result_status := assignment.paddle_subscription_status;
    result_allowed := true;
  elsif assignment.paddle_subscription_status in ('past_due','paused') then
    result_status := assignment.paddle_subscription_status;
    result_allowed := assignment.grace_period_end_date is not null
      and current_date <= assignment.grace_period_end_date;
  elsif assignment.next_payment_due_date is not null and current_date <= assignment.next_payment_due_date then
    result_status := 'active';
    result_allowed := true;
  elsif assignment.grace_period_end_date is not null and current_date <= assignment.grace_period_end_date then
    result_status := 'grace';
    result_allowed := true;
  else
    result_status := coalesce(assignment.paddle_subscription_status, 'expired');
    result_allowed := false;
  end if;

  return query select result_status, result_allowed, not result_allowed,
    plan_row.name, plan_row.id, assignment.paddle_subscription_status,
    assignment.next_payment_due_date, assignment.grace_period_end_date,
    case when result_allowed then
      case when result_status='grace' then 'Grace period: make a payment before it ends.'
           else 'Your church plan is active.' end
    else 'This church does not have an active plan. Choose a plan and make a payment to continue.' end;
end
$$;
revoke all on function public.church_plan_entitlement(uuid) from public,anon;
grant execute on function public.church_plan_entitlement(uuid) to authenticated;

create or replace function public.assert_church_plan_allows_write(target_org uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  allowed boolean;
begin
  select e.allowed into allowed
  from public.church_plan_entitlement(target_org) e;
  if allowed is distinct from true then
    raise exception 'This church has no active plan. Choose a plan and make a payment before continuing.';
  end if;
end
$$;
revoke all on function public.assert_church_plan_allows_write(uuid) from public,anon;
grant execute on function public.assert_church_plan_allows_write(uuid) to authenticated;

create or replace function public.check_plan_before_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op='DELETE' then
    perform public.assert_church_plan_allows_write(old.organization_id);
  else
    perform public.assert_church_plan_allows_write(new.organization_id);
  end if;
  return coalesce(new,old);
end
$$;
revoke all on function public.check_plan_before_write() from public,anon,authenticated;

do $$
declare
  table_name text;
  trigger_name text;
  table_names text[] := array[
    'members','branches','visitors','church_events','event_attendance','announcements',
    'sermons','connect_groups','connect_members','connect_messages','church_families','church_children',
    'church_family_people','bereavement_lists'
  ];
begin
  foreach table_name in array table_names loop
    if to_regclass('public.' || table_name) is not null then
      trigger_name := 'plan_guard_' || table_name;
      execute format('drop trigger if exists %I on public.%I', trigger_name, table_name);
      execute format(
        'create trigger %I before insert or update or delete on public.%I for each row execute function public.check_plan_before_write()',
        trigger_name, table_name
      );
    end if;
  end loop;
end
$$;

drop function if exists public.set_paddle_organization_plan(uuid,uuid,text,text);
create function public.set_paddle_organization_plan(
  target_org uuid,
  target_plan uuid,
  paddle_subscription_id text default null,
  paddle_customer_id text default null,
  payer uuid default null
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  payer uuid;
begin
  if target_org is null or target_plan is null then
    raise exception 'Organization and plan are required.';
  end if;
  if coalesce(current_setting('request.jwt.claim.role',true),'') is distinct from 'service_role'
    and not public.is_org_administrator(target_org) then
    raise exception 'Only a church administrator or platform owner can change the plan.';
  end if;
  if not exists(select 1 from public.plans where id=target_plan and is_active) then
    raise exception 'Plan is not available.';
  end if;

  if payer is null then
    select user_id into payer from public.platform_owners limit 1;
  end if;
  if payer is null then
    raise exception 'A valid payer account is required.';
  end if;

  insert into public.organization_plan_assignments(
    organization_id,plan_id,assigned_by,assigned_at,
    paddle_subscription_id,paddle_customer_id,paddle_subscription_status
  )
  values(
    target_org,target_plan,payer,
    now(),paddle_subscription_id,paddle_customer_id,'active'
  )
  on conflict(organization_id) do update set
    plan_id=excluded.plan_id,
    assigned_by=coalesce(auth.uid(), organization_plan_assignments.assigned_by),
    assigned_at=now(),
    paddle_subscription_id=coalesce(excluded.paddle_subscription_id, organization_plan_assignments.paddle_subscription_id),
    paddle_customer_id=coalesce(excluded.paddle_customer_id, organization_plan_assignments.paddle_customer_id),
    paddle_subscription_status='active';
end
$$;
revoke all on function public.set_paddle_organization_plan(uuid,uuid,text,text,uuid) from public,anon;
grant execute on function public.set_paddle_organization_plan(uuid,uuid,text,text,uuid) to authenticated,service_role;
commit;
