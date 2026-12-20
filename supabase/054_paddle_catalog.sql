begin;

alter table public.plans
  add column if not exists paddle_product_id text,
  add column if not exists paddle_price_id text;

create table if not exists public.paddle_webhook_events (
  event_id text primary key,
  event_type text not null,
  occurred_at timestamptz,
  processed_at timestamptz not null default now()
);

alter table public.paddle_webhook_events enable row level security;
revoke all on public.paddle_webhook_events from public, anon, authenticated;

alter table public.organization_plan_assignments
  add column if not exists paddle_subscription_id text,
  add column if not exists paddle_customer_id text,
  add column if not exists paddle_subscription_status text,
  add column if not exists paddle_scheduled_change_action text,
  add column if not exists paddle_scheduled_change_effective_at timestamptz;

create or replace function public.set_paddle_organization_plan(
  target_org uuid,
  target_plan uuid,
  paddle_subscription_id text default null,
  paddle_customer_id text default null
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if target_org is null or target_plan is null then raise exception 'Organization and plan are required.'; end if;
  if not exists(select 1 from public.plans where id=target_plan and is_active) then
    raise exception 'Plan is not available.';
  end if;

  if not exists(select 1 from public.organization_plan_assignments where organization_id=target_org) then
    raise exception 'Assign the organization plan before starting checkout.';
  end if;

  update public.organization_plan_assignments
  set plan_id=target_plan,
      paddle_subscription_id=coalesce(paddle_subscription_id, $3),
      paddle_customer_id=coalesce(paddle_customer_id, $4),
      assigned_at=now()
  where organization_id=target_org;
end
$$;
revoke all on function public.set_paddle_organization_plan(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.set_paddle_organization_plan(uuid,uuid,text,text) to service_role;

update public.plans
set paddle_product_id = case lower(trim(name))
      when 'community' then 'pro_01m9x7rpc4p856hsmj990npc7f'
      when 'growth' then 'pro_01m9x7rq67dkabm2bpwntcaeh1'
      when 'pro' then 'pro_01m9x7rr150c5yh2cz1cgt685k'
    end,
    paddle_price_id = case lower(trim(name))
      when 'community' then 'pri_01m9x7rpqvh8mgyp9q4fd7fm40'
      when 'growth' then 'pri_01m9x7rqn3f67y92fws8j60zyq'
      when 'pro' then 'pri_01m9x7rre2twcpgyjesn9c6yfg'
    end
where lower(trim(name)) in ('community', 'growth', 'pro');

commit;
