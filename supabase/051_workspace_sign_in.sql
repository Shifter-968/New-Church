-- Apply once after 050_restore_sermon_upload_limit.sql.
begin;

create function public.workspace_sign_in_allowed(target_org uuid default null)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    (public.is_platform_owner() and (target_org is null or exists (
      select 1 from public.organizations o where o.id = target_org
    )))
    or exists (
      select 1 from public.assignments a
      where a.user_id = auth.uid() and a.active
        and (target_org is null or a.organization_id = target_org)
    )
    or (target_org is null and exists (
      select 1 from public.organization_applications a where a.applicant_user_id = auth.uid()
    ))
    or exists (
      select 1 from public.member_registration_reviews r
      where r.user_id = auth.uid() and (target_org is null or r.organization_id = target_org)
    )
    or exists (
      select 1 from public.visitor_registration_reviews r
      where r.user_id = auth.uid() and (target_org is null or r.organization_id = target_org)
    )
  )
$$;

revoke all on function public.workspace_sign_in_allowed(uuid) from public, anon;
grant execute on function public.workspace_sign_in_allowed(uuid) to authenticated;
commit;
