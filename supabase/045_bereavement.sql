-- Apply once after 044_available_member_auto_match.sql.
begin;

alter table public.organizations add column bereavement_enabled boolean not null default false;

create table public.bereavement_lists (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  member_id uuid not null references public.members(id) on delete restrict,
  submitted_by uuid not null references auth.users(id),
  contacts jsonb not null,
  created_at timestamptz not null default now(),
  corrected_at timestamptz,
  corrected_by uuid references auth.users(id),
  unique (organization_id, member_id)
);
alter table public.bereavement_lists enable row level security;
revoke all on public.bereavement_lists from public, anon, authenticated;

create function public.bereavement_org_admin(target_org uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.assignments a
    join public.roles r on r.id = a.role_id and r.organization_id = a.organization_id
    where a.user_id = auth.uid() and a.active and a.organization_id = target_org
      and a.branch_id is null and r.is_org_admin
  )
$$;

create function public.bereavement_status(target_org uuid)
returns table (enabled boolean, can_submit boolean, can_manage boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_org_access(target_org) then
    raise exception 'Church access required.';
  end if;
  return query select o.bereavement_enabled,
    exists (select 1 from public.members m join public.assignments a
      on a.organization_id=m.organization_id and a.user_id=auth.uid() and a.active
      and (a.branch_id is null or a.branch_id=m.branch_id)
      where m.organization_id=o.id and m.user_id=auth.uid() and m.status='active'),
    public.bereavement_org_admin(o.id)
  from public.organizations o where o.id=target_org;
  if not found then raise exception 'Church not found.'; end if;
end
$$;

create function public.set_bereavement_access(target_org uuid, enabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_platform_owner() then raise exception 'Only a platform owner can change bereavement access.'; end if;
  if enabled is null then raise exception 'Select whether access is enabled.'; end if;
  update public.organizations set bereavement_enabled=enabled where id=target_org;
  if not found then raise exception 'Church not found.'; end if;
end
$$;

create function public.valid_bereavement_contacts(contacts jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
begin
  if contacts is null or jsonb_typeof(contacts) <> 'array' then return false; end if;
  if jsonb_array_length(contacts) not between 1 and 20 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(contacts) c
    where jsonb_typeof(c) <> 'object'
      or jsonb_typeof(c->'name') is distinct from 'string'
      or jsonb_typeof(c->'relationship') is distinct from 'string'
      or length(trim(c->>'name')) not between 1 and 100
      or length(trim(c->>'relationship')) not between 1 and 100
      or (c - 'name' - 'relationship') <> '{}'::jsonb
  );
end
$$;

create function public.bereavement_records(target_org uuid)
returns table (id uuid, member_name text, contacts jsonb, created_at timestamptz, is_mine boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.organizations o where o.id=target_org and o.bereavement_enabled)
    or not public.has_org_access(target_org) then raise exception 'Bereavement access is unavailable.'; end if;
  return query select l.id, concat_ws(' ',m.first_name,m.last_name), l.contacts, l.created_at, l.submitted_by=auth.uid()
    from public.bereavement_lists l join public.members m on m.id=l.member_id and m.organization_id=l.organization_id
    where l.organization_id=target_org and (
      public.bereavement_org_admin(target_org)
      or (l.submitted_by=auth.uid() and m.user_id=auth.uid() and m.status='active'
        and exists(select 1 from public.assignments a where a.user_id=auth.uid() and a.active
          and a.organization_id=target_org and (a.branch_id is null or a.branch_id=m.branch_id)))
    ) order by l.created_at desc;
end
$$;

create function public.submit_bereavement_list(target_org uuid, family_contacts jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare member_uuid uuid; result uuid;
begin
  if not public.valid_bereavement_contacts(family_contacts) then
    raise exception 'Enter 1 to 20 family members with a name and relationship.';
  end if;
  if not exists(select 1 from public.organizations where id=target_org and bereavement_enabled) then
    raise exception 'Bereavement access is unavailable.';
  end if;
  select m.id into member_uuid from public.members m
  where m.organization_id=target_org and m.user_id=auth.uid() and m.status='active'
    and exists(select 1 from public.assignments a where a.user_id=auth.uid() and a.active
      and a.organization_id=target_org and (a.branch_id is null or a.branch_id=m.branch_id));
  if member_uuid is null then raise exception 'An active linked member account is required.'; end if;
  insert into public.bereavement_lists(organization_id,member_id,submitted_by,contacts)
    values(target_org,member_uuid,auth.uid(),family_contacts)
    on conflict (organization_id,member_id) do nothing returning id into result;
  if result is null then raise exception 'Your list is already submitted. Contact an organization administrator for corrections.'; end if;
  return result;
end
$$;

create function public.correct_bereavement_list(target_list uuid, family_contacts jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.valid_bereavement_contacts(family_contacts) then
    raise exception 'Enter 1 to 20 family members with a name and relationship.';
  end if;
  update public.bereavement_lists l set contacts=family_contacts,corrected_at=now(),corrected_by=auth.uid()
    where l.id=target_list and public.bereavement_org_admin(l.organization_id)
      and exists(select 1 from public.organizations o where o.id=l.organization_id and o.bereavement_enabled);
  if not found then raise exception 'List unavailable or correction not permitted.'; end if;
end
$$;

revoke all on function public.bereavement_org_admin(uuid),public.bereavement_status(uuid),
 public.set_bereavement_access(uuid,boolean),public.valid_bereavement_contacts(jsonb),
 public.bereavement_records(uuid),public.submit_bereavement_list(uuid,jsonb),
 public.correct_bereavement_list(uuid,jsonb) from public, anon;
grant execute on function public.bereavement_status(uuid),public.set_bereavement_access(uuid,boolean),
 public.bereavement_records(uuid),public.submit_bereavement_list(uuid,jsonb),
 public.correct_bereavement_list(uuid,jsonb) to authenticated;
commit;
