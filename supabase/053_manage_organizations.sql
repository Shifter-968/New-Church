begin;

create or replace function public.update_platform_organization(target_org uuid, target_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_platform_owner() then raise exception 'Only a platform owner can manage organizations.'; end if;
  if target_org is null then raise exception 'Organization required.'; end if;
  if target_name is null or length(trim(target_name)) not between 2 and 120 then
    raise exception 'Organization name must be between 2 and 120 characters.';
  end if;
  update public.organizations set name = trim(target_name) where id = target_org;
  if not found then raise exception 'Organization not found.'; end if;
end
$$;
revoke all on function public.update_platform_organization(uuid,text) from public, anon;
grant execute on function public.update_platform_organization(uuid,text) to authenticated;

create or replace function public.delete_platform_organization(target_org uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare table_name text;
begin
  if not public.is_platform_owner() then raise exception 'Only a platform owner can delete organizations.'; end if;
  if target_org is null then raise exception 'Organization required.'; end if;
  if not exists(select 1 from public.organizations where id=target_org) then raise exception 'Organization not found.'; end if;

  delete from public.bereavement_lists where organization_id=target_org;
  delete from public.church_family_people where organization_id=target_org;
  delete from public.church_families where organization_id=target_org;
  delete from public.church_children_events where organization_id=target_org;
  delete from public.church_children where organization_id=target_org;

  for table_name in
    select distinct c.table_name
    from information_schema.columns c
    where c.table_schema='public'
      and c.column_name='organization_id'
      and c.table_name <> 'organizations'
  loop
    execute format('delete from public.%I where organization_id = $1', table_name)
      using target_org;
  end loop;

  delete from public.organizations where id=target_org;
end
$$;
revoke all on function public.delete_platform_organization(uuid) from public, anon;
grant execute on function public.delete_platform_organization(uuid) to authenticated;

commit;
